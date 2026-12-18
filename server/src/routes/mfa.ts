import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, setSessionCookie, type AuthedRequest } from '../auth.js';
import { createSession } from '../auth.js';
import { verifyPassword } from '../crypto.js';
import { db, getUserById } from '../db.js';
import { asyncHandler, parse } from '../http.js';
import { HttpError, now } from '../util.js';
import { audit } from '../audit.js';
import {
  createMfaChallenge,
  deleteMfaChallenge,
  disableMfa,
  enableMfa,
  generateSecret,
  getMfaChallenge,
  otpauthUrl,
  storePendingSecret,
  verifyTotp,
  verifyUserMfa,
} from '../mfa.js';
import { decryptSecret } from '../crypto.js';

export const mfaRouter = Router();

const attempts = new Map<string, { count: number; resetAt: number }>();

const mfaLoginSchema = z.object({
  challengeToken: z.string().min(10).max(500),
  code: z.string().min(6).max(32),
});

mfaRouter.post(
  '/auth/mfa',
  asyncHandler(async (req, res) => {
    const input = parse(mfaLoginSchema, req.body);
    const key = `${req.ip}:${input.challengeToken.slice(-12)}`;
    const current = attempts.get(key);
    if (!current || current.resetAt <= now()) {
      attempts.set(key, { count: 1, resetAt: now() + 15 * 60_000 });
    } else {
      if (current.count >= 8) throw new HttpError(429, 'Too many verification attempts');
      current.count += 1;
    }

    const challenge = getMfaChallenge(input.challengeToken);
    if (!challenge || !challenge.user.totp_enabled) {
      throw new HttpError(400, 'This sign-in challenge is invalid or has expired');
    }
    if (!verifyUserMfa(challenge.user, input.code)) {
      throw new HttpError(401, 'Incorrect verification code');
    }
    deleteMfaChallenge(challenge.id);
    attempts.delete(key);
    const session = createSession(challenge.user.id, {
      userAgent: req.get('user-agent') ?? '',
      ip: req.ip,
    });
    setSessionCookie(req, res, session.token, session.expiresAt);
    res.json({ ok: true });
  }),
);

mfaRouter.post(
  '/me/mfa/setup',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const row = getUserById(user.id)!;
    if (row.totp_enabled) throw new HttpError(409, 'Two-factor authentication is already enabled');
    const secret = generateSecret();
    storePendingSecret(user.id, secret);
    res.json({ secret, otpauthUrl: otpauthUrl(row.email, secret) });
  }),
);

const codeSchema = z.object({ code: z.string().min(6).max(32) });

mfaRouter.post(
  '/me/mfa/enable',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const row = getUserById(user.id)!;
    if (row.totp_enabled) throw new HttpError(409, 'Two-factor authentication is already enabled');
    const secret = decryptSecret(row.totp_secret_enc);
    if (!secret) throw new HttpError(400, 'Start two-factor setup first');
    const input = parse(codeSchema, req.body);
    if (!verifyTotp(secret, input.code)) throw new HttpError(401, 'Incorrect verification code');
    const codes = enableMfa(user.id);
    audit({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: 'mfa.enable',
      targetType: 'user',
      targetId: user.id,
    });
    res.json({ recoveryCodes: codes });
  }),
);

const disableSchema = z.object({
  password: z.string().min(1).max(200),
  code: z.string().min(6).max(32),
});

mfaRouter.post(
  '/me/mfa/disable',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const row = getUserById(user.id)!;
    if (!row.totp_enabled) throw new HttpError(400, 'Two-factor authentication is not enabled');
    const input = parse(disableSchema, req.body);
    if (!(await verifyPassword(input.password, row.password_hash))) {
      throw new HttpError(403, 'Password is incorrect');
    }
    if (!verifyUserMfa(row, input.code)) {
      throw new HttpError(401, 'Incorrect verification code');
    }
    disableMfa(user.id);
    audit({
      workspaceId: user.workspaceId,
      actorId: user.id,
      action: 'mfa.disable',
      targetType: 'user',
      targetId: user.id,
    });
    res.json({ ok: true });
  }),
);
