import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  requireAuth,
  requireAdmin,
  setSessionCookie,
  toAuthUser,
  createSession,
  parseCookies,
  type AuthedRequest,
} from '../auth.js';
import { db, getWorkspace, getWorkspaceById, workspaceSettings, type UserRow } from '../db.js';
import { env } from '../env.js';
import { asyncHandler, parse } from '../http.js';
import { fetchDiscovery, getSsoConfig, saveSsoConfig, ssoSummary } from '../sso.js';
import { audit } from '../audit.js';
import { hashPassword, sha256 } from '../crypto.js';
import { createMfaChallenge } from '../mfa.js';
import { addAccount, emailTaken } from '../services/accounts.js';
import { HttpError, newId, now } from '../util.js';

export const ssoRouter = Router();

const STATE_COOKIE = 'accord_sso_state';

function baseUrl(req: { protocol: string; get: (name: string) => string | undefined }): string {
  return (env.appOrigin || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

ssoRouter.get('/auth/sso/status', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT w.id, w.name FROM sso_configs s JOIN workspaces w ON w.id=s.workspace_id
       WHERE s.enabled=1 AND s.issuer != '' AND s.client_id != '' ORDER BY w.created_at`,
    )
    .all() as unknown as { id: string; name: string }[];
  res.json({
    enabled: rows.length > 0,
    workspaceId: rows[0]?.id ?? null,
    workspaceName: rows[0]?.name ?? null,
    workspaces: rows.map((row) => ({ id: row.id, name: row.name })),
  });
});

ssoRouter.get(
  '/auth/sso/start',
  asyncHandler(async (req, res) => {
    const requestedWorkspace = String(req.query.workspaceId ?? '');
    let workspace = requestedWorkspace ? getWorkspaceById(requestedWorkspace) : undefined;
    if (!workspace) {
      const rows = db
        .prepare(
          `SELECT w.id FROM sso_configs s JOIN workspaces w ON w.id=s.workspace_id
           WHERE s.enabled=1 AND s.issuer != '' AND s.client_id != '' ORDER BY w.created_at LIMIT 1`,
        )
        .all() as unknown as { id: string }[];
      workspace = rows[0] ? getWorkspaceById(rows[0].id) : undefined;
    }
    if (!workspace) throw new HttpError(400, 'SSO is not configured');
    const config = getSsoConfig(workspace.id);
    if (!config?.enabled || !config.issuer || !config.clientId) {
      throw new HttpError(400, 'SSO is not configured');
    }
    const discovery = await fetchDiscovery(config.issuer);
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = `${baseUrl(req)}/api/auth/sso/callback`;
    db.prepare('DELETE FROM sso_states WHERE expires_at < ?').run(now());
    db.prepare(
      'INSERT INTO sso_states (id,workspace_id,state_hash,nonce,code_verifier,redirect_uri,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?)',
    ).run(
      newId(),
      workspace.id,
      sha256(state),
      nonce,
      verifier,
      redirectUri,
      now() + 10 * 60_000,
      now(),
    );
    // Ties the sign-in to this browser, so a link from someone else cannot sign you in as them.
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      path: '/api/auth/sso',
      maxAge: 10 * 60_000,
    });
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', config.scopes);
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    res.redirect(url.toString());
  }),
);

ssoRouter.get(
  '/auth/sso/callback',
  asyncHandler(async (req, res) => {
    const stateRows = db
      .prepare(
        `SELECT workspace_id FROM sso_states WHERE state_hash=? AND expires_at > ?`,
      )
      .get(createHash('sha256').update(String(req.query.state ?? '')).digest('hex'), now()) as
      | { workspace_id: string }
      | undefined;
    const workspace = stateRows ? getWorkspaceById(stateRows.workspace_id) : undefined;
    if (!workspace) throw new HttpError(400, 'SSO state is invalid or expired');
    const config = getSsoConfig(workspace.id);
    if (!config?.enabled || !config.issuer || !config.clientId) {
      throw new HttpError(400, 'SSO is not configured');
    }
    const code = String(req.query.code ?? '');
    const state = String(req.query.state ?? '');
    if (!code || !state) throw new HttpError(400, 'Missing SSO code or state');
    if (parseCookies(req.headers.cookie)[STATE_COOKIE] !== state) {
      throw new HttpError(400, 'This sign-in was started in another browser. Start again from the sign-in page.');
    }
    res.clearCookie(STATE_COOKIE, { path: '/api/auth/sso' });

    const stateRow = db
      .prepare('SELECT * FROM sso_states WHERE state_hash=? AND expires_at > ?')
      .get(sha256(state), now()) as
      | {
          id: string;
          workspace_id: string;
          nonce: string;
          code_verifier: string;
          redirect_uri: string;
        }
      | undefined;
    if (!stateRow) throw new HttpError(400, 'SSO state is invalid or expired');
    db.prepare('DELETE FROM sso_states WHERE id=?').run(stateRow.id);

    const discovery = await fetchDiscovery(config.issuer);
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: stateRow.redirect_uri,
      client_id: config.clientId,
      code_verifier: stateRow.code_verifier,
    });
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    };
    const methods = discovery.token_endpoint_auth_methods_supported ?? ['client_secret_post'];
    if (methods.includes('client_secret_basic') && config.clientSecret) {
      headers.authorization = `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
    } else if (config.clientSecret) {
      body.set('client_secret', config.clientSecret);
    }
    const tokenRes = await fetch(discovery.token_endpoint, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (!tokenRes.ok) throw new HttpError(502, 'SSO token exchange failed');
    const tokenData = (await tokenRes.json()) as { id_token?: string };
    if (!tokenData.id_token) throw new HttpError(502, 'SSO provider did not return an ID token');

    const jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
    const { payload } = await jwtVerify(tokenData.id_token, jwks, {
      issuer: discovery.issuer,
      audience: config.clientId,
    });
    if (payload.nonce !== stateRow.nonce) throw new HttpError(400, 'SSO nonce mismatch');
    const email = String(payload.email ?? payload.preferred_username ?? '').trim().toLowerCase();
    const name = String(payload.name ?? payload.preferred_username ?? email.split('@')[0] ?? 'Member');
    if (!email) throw new HttpError(400, 'SSO provider did not return an email');
    // Some providers, including Microsoft, leave this out. An explicit "no" is never accepted, because
    // the email decides which account is opened.
    if (payload.email_verified !== undefined && String(payload.email_verified) !== 'true') {
      throw new HttpError(403, 'Your sign-in provider has not verified this email address');
    }
    if (config.allowedDomains.length) {
      const domain = email.split('@')[1] ?? '';
      if (!config.allowedDomains.some((entry) => domain === entry || domain.endsWith(`.${entry}`))) {
        throw new HttpError(403, 'This email domain is not allowed');
      }
    }

    let user = db
      .prepare("SELECT * FROM users WHERE workspace_id=? AND lower(email)=? AND role != 'bot'")
      .get(workspace.id, email) as UserRow | undefined;
    if (!user) {
      if (!config.allowCreate) throw new HttpError(403, 'No Accord account exists for this email');
      const passwordHash = await hashPassword(randomBytes(24).toString('base64url'));
      if (emailTaken(workspace.id, email)) throw new HttpError(409, 'Try signing in again');
      const id = addAccount({
        workspaceId: workspace.id,
        email,
        name,
        passwordHash,
        locale: workspaceSettings(workspace).locale,
      });
      user = db.prepare('SELECT * FROM users WHERE id=?').get(id) as unknown as UserRow;
    } else {
      db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(user.id);
      if (payload.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name.slice(0, 80), user.id);
    }
    if (user.disabled) throw new HttpError(403, 'This account is disabled');
    if (user.must_change_password) {
      // They sign in through the school, so the admin's temporary password is switched off instead.
      db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(
        await hashPassword(randomBytes(24).toString('base64url')),
        user.id,
      );
    }
    if (user.totp_enabled) {
      // After the #, so the one-time token never reaches a server log.
      res.redirect(`/#mfa=${createMfaChallenge(user.id)}`);
      return;
    }

    const session = createSession(user.id, {
      userAgent: req.get('user-agent') ?? '',
      ip: req.ip,
    });
    setSessionCookie(req, res, session.token, session.expiresAt);
    audit({
      workspaceId: workspace.id,
      actorId: user.id,
      action: 'sso.login',
      targetType: 'user',
      targetId: user.id,
    });
    res.redirect('/');
  }),
);

// Admin config
ssoRouter.get('/admin/sso', requireAuth, requireAdmin, (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({ sso: ssoSummary(workspace.id) });
});

const ssoSchema = z.object({
  enabled: z.boolean(),
  issuer: z.string().trim().max(500).default(''),
  clientId: z.string().trim().max(300).default(''),
  clientSecret: z.string().max(500).optional(),
  scopes: z.string().trim().max(300).default('openid email profile'),
  allowCreate: z.boolean().default(true),
  allowedDomains: z.array(z.string().trim().max(200)).max(50).default([]),
});

ssoRouter.put('/admin/sso', requireAuth, requireAdmin, (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const input = parse(ssoSchema, req.body);
  if (input.enabled && (!input.issuer || !input.clientId)) {
    throw new HttpError(400, 'Issuer and client ID are required when SSO is enabled');
  }
  const summary = saveSsoConfig(workspace.id, input);
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'sso.update',
    targetType: 'workspace',
    targetId: workspace.id,
    detail: { enabled: input.enabled, issuer: input.issuer },
  });
  res.json({ sso: summary });
});

ssoRouter.post(
  '/admin/sso/test',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const input = parse(ssoSchema.partial(), req.body ?? {});
    const stored = getSsoConfig(workspace.id);
    const issuer = input.issuer || stored?.issuer;
    if (!issuer) throw new HttpError(400, 'Issuer is required');
    try {
      const discovery = await fetchDiscovery(issuer);
      res.json({ ok: true, discovery });
    } catch (error) {
      throw new HttpError(502, `SSO discovery failed: ${(error as Error).message}`);
    }
  }),
);
