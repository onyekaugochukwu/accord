import { hasLiveLessons } from '../study/store.js';
import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  findUsersByCredentials,
  checkLoginThrottle,
  clearLoginFailures,
  createSession,
  recordLoginFailure,
  requireAuth,
  setSessionCookie,
  toAuthUser,
  clearSession,
  parseCookies,
  SESSION_COOKIE,
  type AuthedRequest,
} from '../auth.js';
import {
  db,
  defaultSettings,
  getWorkspace,
  getWorkspaceById,
  getUserById,
  runWithWorkspace,
  workspaceSettings,
  type UserRow,
} from '../db.js';
import { hashPassword, hashToken, verifyPassword } from '../crypto.js';
import { addAccount, assignUsername, claimableUsername, emailTaken } from '../services/accounts.js';
import { asyncHandler, parse } from '../http.js';
import { HttpError, newId, now, safeJson } from '../util.js';
import { canUseBroadcastMentions } from '../access.js';
import { listChannelsForUser, workspaceMembers } from '../services/channels.js';
import { onlineUserIds } from '../realtime.js';
import { createMfaChallenge } from '../mfa.js';
import { sendVerificationForUser, verifyEmailToken } from '../verification.js';
import { getSmtpConfig } from '../email.js';
import { isPasswordResetConfigured } from '../email.js';

export const metaRouter = Router();

function publicUser(user: UserRow) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    role: user.role,
    avatar: user.avatar,
    canReview: user.role === 'admin' || Boolean(user.can_review),
    locale: user.locale || 'en',
    createdAt: user.created_at,
  };
}

export function bootstrapPayload(req: AuthedRequest) {
  const workspace = getWorkspace();
  if (!workspace) return { needsSetup: true as const, authenticated: false };
  const passwordResetEnabled = isPasswordResetConfigured(workspace.id);
  const baseSettings = workspaceSettings(workspace);
  const user = req.user;
  const isReviewer = Boolean(user && (user.role === 'admin' || user.canReview));
  if (!user) {
    return {
      needsSetup: false as const,
      authenticated: false,
      workspaceName: workspace.name,
      workspaceDisabled: Boolean(workspace.disabled_at),
      passwordResetEnabled,
      locale: baseSettings.locale || 'en',
      theme: baseSettings.theme || 'system',
    };
  }

  const settings = baseSettings;
  const smtp = getSmtpConfig(workspace.id);
  const currentRow = getUserById(user.id);
  // Nothing about the workspace is shown until the email is verified and a temporary password replaced.
  const pending = !user.emailVerified || user.mustChangePassword;
  const workspaceChoices = currentRow
    ? (db
        .prepare(
          `SELECT w.id AS workspace_id, w.name AS workspace_name, u.id AS user_id, u.role
           FROM users u JOIN workspaces w ON w.id=u.workspace_id
           WHERE lower(u.email)=lower(?) AND u.password_hash=? AND u.disabled=0 AND u.role != 'bot'
           ORDER BY w.created_at`,
        )
        .all(currentRow.email, currentRow.password_hash) as unknown as {
        workspace_id: string;
        workspace_name: string;
        user_id: string;
        role: string;
      }[])
    : [];

  if (workspace.disabled_at) {
    return {
      needsSetup: false as const,
      authenticated: true,
      user: { ...user, createdAt: getUserById(user.id)?.created_at ?? 0 },
      workspace: {
        id: workspace.id,
        name: workspace.name,
        createdAt: workspace.created_at,
        disabled: true,
        disabledAt: workspace.disabled_at,
        ...(user.role === 'admin' ? { inviteCode: workspace.invite_code } : {}),
        ...(isReviewer ? { settings } : {}),
      },
      workspaceDisabled: true,
      isAdmin: user.role === 'admin',
      isReviewer,
      passwordResetEnabled,
      theme: baseSettings.theme || 'system',
      canBroadcast: canUseBroadcastMentions(user, baseSettings),
    };
  }

  return {
    needsSetup: false as const,
    authenticated: true,
    user: { ...user, createdAt: getUserById(user.id)?.created_at ?? 0 },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      createdAt: workspace.created_at,
      disabled: false,
      disabledAt: null,
      ...(user.role === 'admin' ? { inviteCode: workspace.invite_code } : {}),
      ...(isReviewer ? { settings } : {}),
    },
    channels: pending ? [] : listChannelsForUser(workspace.id, user.id),
    users: pending ? [] : workspaceMembers(workspace.id, user.role === 'admin'),
    onlineUserIds: pending ? [] : onlineUserIds(),
    isAdmin: user.role === 'admin',
    isReviewer,
    workspaceDisabled: false,
    passwordResetEnabled,
    theme: baseSettings.theme || 'system',
    canBroadcast: canUseBroadcastMentions(user, baseSettings),
    studyAvailable: !pending && hasLiveLessons(workspace.id),
    emailAvailable: Boolean(smtp?.enabled && smtp.host && smtp.fromEmail),
    workspaces: workspaceChoices.map((choice) => ({
      id: choice.workspace_id,
      name: choice.workspace_name,
      userId: choice.user_id,
      role: choice.role,
      current: choice.workspace_id === workspace.id,
    })),
  };
}

metaRouter.get('/bootstrap', (req, res) => {
  res.json(bootstrapPayload(req as AuthedRequest));
});

metaRouter.get('/users', requireAuth, (req, res) => {
  const user = (req as AuthedRequest).user!;
  res.json({ users: workspaceMembers(user.workspaceId, user.role === 'admin') });
});

const setupSchema = z.object({
  workspaceName: z.string().trim().min(1, 'Workspace name is required').max(80),
  name: z.string().trim().min(1, 'Your name is required').max(80),
  email: z.string().trim().email('Enter a valid email').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  locale: z.enum(['en', 'es', 'fr', 'ar']).optional(),
});

metaRouter.post(
  '/setup',
  asyncHandler(async (req, res) => {
    const input = parse(setupSchema, req.body);
    const existingUsers = db.prepare('SELECT COUNT(*) AS total FROM users').get() as { total: number };
    if (Number(existingUsers.total) > 0) throw new HttpError(409, 'This server is already set up');

    const workspaceId = newId();
    const userId = newId();
    const inviteCode = randomBytes(5).toString('hex').toUpperCase();
    const createdAt = now();
    const passwordHash = await hashPassword(input.password);

    db.exec('BEGIN');
    try {
      // Checked again because another setup request may have finished while the password was hashed.
      if (db.prepare('SELECT 1 FROM users').get()) throw new HttpError(409, 'This server is already set up');
      db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(
        workspaceId,
        input.workspaceName,
        inviteCode,
        JSON.stringify({ ...defaultSettings, locale: input.locale || 'en' }),
        createdAt,
      );
      db.prepare(
        `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,locale,created_at)
         VALUES (?,?,?,?,?,'admin',?,?,?)`,
      ).run(
        userId,
        workspaceId,
        input.email.toLowerCase(),
        input.name,
        passwordHash,
        '#e8912d,#c2410c',
        input.locale || 'en',
        createdAt,
      );
      assignUsername(workspaceId, userId, input.name);
      db.prepare(
        `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
         VALUES (?,?,?,?,?,'bot',?,?)`,
      ).run(
        newId(),
        workspaceId,
        'bot@accord.local',
        'Accord AI',
        '*',
        '#1264a3,#0b4f80',
        createdAt,
      );

      const channels = [
        { name: 'general', topic: 'Everything that does not have a home yet', questions: false },
        {
          name: 'questions',
          topic: 'Ask a question here. AI drafts are reviewed by staff before posting.',
          questions: true,
        },
        { name: 'random', topic: 'Non-work banter and watercooler chat', questions: false },
      ];
      const insertChannel = db.prepare(
        `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,created_by,created_at)
         VALUES (?,?,?,'channel',?,?,'[]',?,?)`,
      );
      for (const channel of channels) {
        insertChannel.run(
          newId(),
          workspaceId,
          channel.name,
          channel.topic,
          channel.questions ? 1 : 0,
          userId,
          createdAt,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    const session = createSession(userId, { userAgent: req.get('user-agent') ?? '', ip: req.ip });
    setSessionCookie(req, res, session.token, session.expiresAt);
    const user = getUserById(userId)!;
    (req as AuthedRequest).user = toAuthUser(user);
    res.status(201).json(bootstrapPayload(req as AuthedRequest));
  }),
);

const loginSchema = z.object({
  email: z.string().trim().min(1).max(160),
  password: z.string().min(1).max(200),
});

metaRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const input = parse(loginSchema, req.body);
    const throttleKey = `${req.ip}:${input.email.toLowerCase()}`;
    checkLoginThrottle(throttleKey);
    // Counted before checking, so many guesses sent at once cannot all slip through.
    recordLoginFailure(throttleKey);
    const matches = await findUsersByCredentials(input.email, input.password);
    if (!matches.length) throw new HttpError(401, 'Incorrect email or password');
    clearLoginFailures(throttleKey);
    if (matches.length > 1) {
      const token = randomBytes(24).toString('base64url');
      workspaceLoginChoices.set(token, {
        userIds: matches.map((match) => match.id),
        expiresAt: Date.now() + 5 * 60_000,
      });
      const choices = matches.map((match) => {
        const target = getWorkspaceById(match.workspace_id)!;
        return { id: target.id, name: target.name, userId: match.id, role: match.role, current: false };
      });
      res.json({ workspaceChoices: choices, challengeToken: token });
      return;
    }
    const user = matches[0]!;
    if (user.totp_enabled) {
      const challengeToken = createMfaChallenge(user.id);
      res.json({ mfaRequired: true, challengeToken });
      return;
    }
    const session = createSession(user.id, {
      userAgent: req.get('user-agent') ?? '',
      ip: req.ip,
    });
    setSessionCookie(req, res, session.token, session.expiresAt);
    const workspace = getWorkspaceById(user.workspace_id)!;
    (req as AuthedRequest).user = toAuthUser(user);
    (req as AuthedRequest).workspace = workspace;
    runWithWorkspace(workspace, () => res.json(bootstrapPayload(req as AuthedRequest)));
  }),
);

const registerSchema = z.object({
  inviteCode: z.string().trim().min(1, 'Invite code is required').max(40),
  name: z.string().trim().min(1, 'Your name is required').max(80),
  username: z.string().max(60).optional(),
  email: z.string().trim().email('Enter a valid email').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  locale: z.enum(['en', 'es', 'fr', 'ar']).optional(),
});

metaRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const input = parse(registerSchema, req.body);
    const workspace = db
      .prepare('SELECT * FROM workspaces WHERE upper(invite_code)=upper(?)')
      .get(input.inviteCode.trim()) as
      | import('../db.js').WorkspaceRow
      | undefined;
    if (!workspace) throw new HttpError(403, 'Invalid invite code');
    const settings = workspaceSettings(workspace);
    if (settings.inviteExpiresAt && settings.inviteExpiresAt < Date.now()) {
      throw new HttpError(403, 'The invite link has expired');
    }
    if (settings.allowedEmailDomains.length) {
      const domain = input.email.split('@')[1]?.toLowerCase() ?? '';
      if (!settings.allowedEmailDomains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`))) {
        throw new HttpError(403, 'This email domain is not allowed to join');
      }
    }
    const passwordHash = await hashPassword(input.password);
    if (emailTaken(workspace.id, input.email)) throw new HttpError(409, 'An account with that email already exists');
    // Left empty, one is made from the name.
    const username = input.username?.trim()
      ? claimableUsername(workspace.id, input.username, input.name)
      : undefined;
    const userId = addAccount({
      username,
      workspaceId: workspace.id,
      email: input.email,
      name: input.name,
      passwordHash,
      locale: input.locale || settings.locale,
    });

    const smtp = getSmtpConfig(workspace.id);
    const requiresVerification =
      settings.requireEmailVerification && Boolean(smtp?.enabled && smtp.host);
    if (requiresVerification) {
      db.prepare('UPDATE users SET email_verified=0 WHERE id=?').run(userId);
    }
    const session = createSession(userId, { userAgent: req.get('user-agent') ?? '', ip: req.ip });
    setSessionCookie(req, res, session.token, session.expiresAt);
    const user = getUserById(userId)!;
    (req as AuthedRequest).user = toAuthUser(user);
    if (requiresVerification) {
      void sendVerificationForUser(userId);
    }
    (req as AuthedRequest).workspace = workspace;
    runWithWorkspace(workspace, () => res.status(201).json(bootstrapPayload(req as AuthedRequest)));
  }),
);

const verifyEmailSchema = z.object({ token: z.string().min(10).max(500) });

metaRouter.post(
  '/auth/verify-email',
  asyncHandler(async (req, res) => {
    const input = parse(verifyEmailSchema, req.body);
    const verified = verifyEmailToken(input.token);
    if (!verified) throw new HttpError(400, 'This verification link is invalid or has expired');
    res.json({ ok: true });
  }),
);

metaRouter.post(
  '/auth/resend-verification',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    if (user.emailVerified) {
      res.json({ ok: true, alreadyVerified: true });
      return;
    }
    const sent = await sendVerificationForUser(user.id);
    if (!sent) throw new HttpError(400, 'Email delivery is not configured');
    res.json({ ok: true });
  }),
);

const workspaceLoginChoices = new Map<string, { userIds: string[]; expiresAt: number }>();

const selectWorkspaceSchema = z.object({
  challengeToken: z.string().min(10).max(500),
  userId: z.string().min(1).max(100),
});

metaRouter.post(
  '/auth/select-workspace',
  asyncHandler(async (req, res) => {
    const input = parse(selectWorkspaceSchema, req.body);
    const choice = workspaceLoginChoices.get(input.challengeToken);
    if (!choice || choice.expiresAt < Date.now() || !choice.userIds.includes(input.userId)) {
      throw new HttpError(400, 'Workspace selection expired; sign in again');
    }
    workspaceLoginChoices.delete(input.challengeToken);
    const user = getUserById(input.userId);
    if (!user || user.disabled) throw new HttpError(403, 'This account is disabled');
    if (user.totp_enabled) {
      const challengeToken = createMfaChallenge(user.id);
      res.json({ mfaRequired: true, challengeToken });
      return;
    }
    const session = createSession(user.id, {
      userAgent: req.get('user-agent') ?? '',
      ip: req.ip,
    });
    setSessionCookie(req, res, session.token, session.expiresAt);
    const workspace = getWorkspaceById(user.workspace_id)!;
    (req as AuthedRequest).user = toAuthUser(user);
    (req as AuthedRequest).workspace = workspace;
    runWithWorkspace(workspace, () => res.json(bootstrapPayload(req as AuthedRequest)));
  }),
);

const switchWorkspaceSchema = z.object({ workspaceId: z.string().min(1).max(100) });

metaRouter.post(
  '/auth/switch-workspace',
  requireAuth,
  asyncHandler(async (req, res) => {
    const current = (req as AuthedRequest).user!;
    const input = parse(switchWorkspaceSchema, req.body);
    const currentRow = getUserById(current.id);
    if (!currentRow) throw new HttpError(401, 'Not signed in');
    const target = db
      .prepare(
        `SELECT * FROM users WHERE workspace_id=? AND lower(email)=lower(?) AND password_hash=? AND disabled=0`,
      )
      .get(input.workspaceId, currentRow.email, currentRow.password_hash) as UserRow | undefined;
    if (!target) throw new HttpError(403, 'No matching account in that workspace');
    if (target.totp_enabled && !currentRow.totp_enabled) {
      throw new HttpError(403, 'That workspace needs your two-factor code. Sign out and sign in to it.');
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) throw new HttpError(401, 'Not signed in');
    db.prepare('UPDATE sessions SET user_id=? WHERE token_hash=?').run(target.id, hashToken(token));
    res.json({ ok: true, workspaceId: target.workspace_id });
  }),
);

const temporaryPasswordSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

// Replaces a password an admin chose. The person has just signed in with it, so it is not asked for again.
metaRouter.post(
  '/auth/temporary-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    if (!user.mustChangePassword) throw new HttpError(400, 'Change your password in your profile settings');
    const input = parse(temporaryPasswordSchema, req.body);
    const row = getUserById(user.id)!;
    if (await verifyPassword(input.password, row.password_hash)) {
      throw new HttpError(400, 'Choose a password that is different from the temporary one');
    }
    const hash = await hashPassword(input.password);
    db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?').run(hash, user.id);
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? '';
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash != ?').run(user.id, hashToken(token));
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
    res.json({ ok: true });
  }),
);

const createWorkspaceSchema = z.object({ name: z.string().trim().min(1).max(80) });

metaRouter.post(
  '/workspaces',
  requireAuth,
  asyncHandler(async (req, res) => {
    const current = (req as AuthedRequest).user!;
    if (current.role !== 'admin') throw new HttpError(403, 'Admins only');
    const currentRow = getUserById(current.id);
    if (!currentRow) throw new HttpError(401, 'Not signed in');
    const input = parse(createWorkspaceSchema, req.body);
    const workspaceId = newId();
    const userId = newId();
    const inviteCode = randomBytes(5).toString('hex').toUpperCase();
    const createdAt = now();
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(
        workspaceId,
        input.name,
        inviteCode,
        JSON.stringify({ ...defaultSettings, locale: currentRow.locale || 'en' }),
        createdAt,
      );
      db.prepare(
        `INSERT INTO users (id,workspace_id,email,name,password_hash,role,can_review,avatar,email_verified,totp_enabled,totp_secret_enc,locale,created_at)
         VALUES (?,?,?,?,?,'admin',0,?,?,?,?,?,?)`,
      ).run(
        userId,
        workspaceId,
        currentRow.email,
        currentRow.name,
        currentRow.password_hash,
        currentRow.avatar,
        currentRow.email_verified,
        currentRow.totp_enabled,
        currentRow.totp_secret_enc,
        currentRow.locale || 'en',
        createdAt,
      );
      assignUsername(workspaceId, userId, currentRow.name);
      db.prepare(
        `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,email_verified,created_at)
         VALUES (?,?,?,?,?,'bot',?,1,?)`,
      ).run(
        newId(),
        workspaceId,
        'bot@accord.local',
        'Accord AI',
        '*',
        '#1264a3,#0b4f80',
        createdAt,
      );
      const channels = [
        { name: 'general', topic: 'Everything that does not have a home yet', questions: false },
        {
          name: 'questions',
          topic: 'Ask a question here. AI drafts are reviewed by staff before posting.',
          questions: true,
        },
        { name: 'random', topic: 'Non-work banter and watercooler chat', questions: false },
      ];
      const insertChannel = db.prepare(
        `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,created_by,created_at)
         VALUES (?,?,?,'channel',?,?,'[]',?,?)`,
      );
      const insertMember = db.prepare(
        'INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)',
      );
      for (const channel of channels) {
        const channelId = newId();
        insertChannel.run(channelId, workspaceId, channel.name, channel.topic, channel.questions ? 1 : 0, userId, createdAt);
        insertMember.run(channelId, userId, createdAt);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    res.status(201).json({ workspaceId });
  }),
);

metaRouter.post('/logout', (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  username: z.string().max(60).optional(),
  avatar: z
    .string()
    .max(900_000)
    .refine(
      (value) =>
        /^#[0-9a-fA-F]{6},#[0-9a-fA-F]{6}$/.test(value) ||
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value),
      'Invalid avatar',
    )
    .optional(),
  currentPassword: z.string().max(200).optional(),
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(200).optional(),
  locale: z.enum(['en', 'es', 'fr', 'ar']).optional(),
});

metaRouter.get('/me/sessions', requireAuth, (req, res) => {
  const user = (req as AuthedRequest).user!;
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const current = token
    ? (db.prepare('SELECT id FROM sessions WHERE token_hash=?').get(hashToken(token)) as
        | { id: string }
        | undefined)
    : undefined;
  const rows = db
    .prepare(
      `SELECT id, user_agent, ip, created_at, last_seen, expires_at FROM sessions
       WHERE user_id=? AND expires_at > ? ORDER BY last_seen DESC LIMIT 20`,
    )
    .all(user.id, Date.now()) as unknown as {
    id: string;
    user_agent: string | null;
    ip: string | null;
    created_at: number;
    last_seen: number | null;
    expires_at: number;
  }[];
  res.json({
    sessions: rows.map((row) => ({
      id: row.id,
      userAgent: row.user_agent,
      ip: row.ip,
      createdAt: row.created_at,
      lastSeen: row.last_seen,
      expiresAt: row.expires_at,
      current: row.id === current?.id,
    })),
  });
});

metaRouter.delete(
  '/me/sessions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const sessionId = String(req.params.id);
    const target = db
      .prepare('SELECT token_hash FROM sessions WHERE id=? AND user_id=?')
      .get(sessionId, user.id) as { token_hash: string } | undefined;
    if (!target) throw new HttpError(404, 'Session not found');
    db.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').run(sessionId, user.id);
    if (token && hashToken(token) === target.token_hash) clearSession(req, res);
    res.json({ ok: true });
  }),
);

metaRouter.post('/me/sessions/revoke-others', requireAuth, (req, res) => {
  const user = (req as AuthedRequest).user!;
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const current = token
    ? (db.prepare('SELECT id FROM sessions WHERE token_hash=?').get(hashToken(token)) as
        | { id: string }
        | undefined)
    : undefined;
  if (current) {
    db.prepare('DELETE FROM sessions WHERE user_id=? AND id != ?').run(user.id, current.id);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  }
  res.json({ ok: true });
});

metaRouter.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const input = parse(profileSchema, req.body);
    const row = getUserById(user.id)!;

    if (input.newPassword) {
      if (!input.currentPassword || !(await verifyPassword(input.currentPassword, row.password_hash))) {
        throw new HttpError(403, 'Current password is incorrect');
      }
    }

    // Checked before anything is saved, so a taken username does not leave half the changes applied.
    if (input.username !== undefined) {
      const username = claimableUsername(row.workspace_id, input.username, input.name ?? row.name, user.id);
      db.prepare('UPDATE users SET username=? WHERE id=?').run(username, user.id);
    }
    if (input.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(input.name, user.id);
    if (input.avatar) db.prepare('UPDATE users SET avatar=? WHERE id=?').run(input.avatar, user.id);
    if (input.locale) db.prepare('UPDATE users SET locale=? WHERE id=?').run(input.locale, user.id);
    if (input.newPassword) {
      const hash = await hashPassword(input.newPassword);
      db.prepare('UPDATE users SET password_hash=?, must_change_password=0 WHERE lower(email)=lower(?)').run(hash, row.email);
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token) {
        db.prepare(
          `DELETE FROM sessions WHERE token_hash != ?
             AND user_id IN (SELECT id FROM users WHERE lower(email)=lower(?))`,
        ).run(hashToken(token), row.email);
      }
    }

    const updated = getUserById(user.id)!;
    res.json({ user: publicUser(updated) });
  }),
);
