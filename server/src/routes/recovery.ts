import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, getWorkspaceById, type UserRow } from '../db.js';
import { env } from '../env.js';
import { hashPassword, hashToken } from '../crypto.js';
import { getSmtpConfig, sendPasswordResetEmail } from '../email.js';
import { asyncHandler, parse } from '../http.js';
import { HttpError, newId, now } from '../util.js';

export const recoveryRouter = Router();

const RESET_TTL_MINUTES = 60;
const requestThrottle = new Map<string, { count: number; resetAt: number }>();

function throttled(key: string, limit: number, windowMs: number): boolean {
  const current = requestThrottle.get(key);
  if (!current || current.resetAt <= now()) {
    requestThrottle.set(key, { count: 1, resetAt: now() + windowMs });
    return false;
  }
  if (current.count >= limit) return true;
  current.count += 1;
  return false;
}

const forgotSchema = z.object({
  email: z.string().trim().email().max(160),
});

recoveryRouter.post(
  '/auth/forgot-password',
  asyncHandler(async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.json({ ok: true });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    const ipKey = `ip:${req.ip}`;
    const emailKey = `email:${email}`;
    if (throttled(ipKey, 10, 15 * 60_000) || throttled(emailKey, 3, 15 * 60_000)) {
      res.json({ ok: true });
      return;
    }

    const user = db
      .prepare(
        "SELECT * FROM users WHERE lower(email)=lower(?) AND role != 'bot' AND disabled=0 ORDER BY created_at LIMIT 1",
      )
      .get(email) as UserRow | undefined;
    const workspace = user ? getWorkspaceById(user.workspace_id) : undefined;
    const config = workspace ? getSmtpConfig(workspace.id) : null;

    res.json({ ok: true });
    if (!user || !config?.enabled || !config.host || !config.fromEmail) return;

    const token = randomBytes(32).toString('base64url');
    const expiresAt = now() + RESET_TTL_MINUTES * 60_000;
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
    db.prepare(
      'INSERT INTO password_resets (id,user_id,token_hash,expires_at,used_at,created_at) VALUES (?,?,?,?,NULL,?)',
    ).run(newId(), user.id, hashToken(token), expiresAt, now());

    const origin = (env.appOrigin || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(token)}`;

    void sendPasswordResetEmail({
      config,
      to: user.email,
      name: user.name,
      workspaceName: workspace!.name,
      resetUrl,
      expiresMinutes: RESET_TTL_MINUTES,
    }).catch((error) => {
      console.warn('[accord] password reset email failed:', (error as Error).message);
      db.prepare('DELETE FROM password_resets WHERE token_hash=?').run(hashToken(token));
    });
  }),
);

const resetSchema = z.object({
  token: z.string().min(10).max(500),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

recoveryRouter.post(
  '/auth/reset-password',
  asyncHandler(async (req, res) => {
    const input = parse(resetSchema, req.body);
    const tokenHash = hashToken(input.token);
    const row = db
      .prepare(
        `SELECT pr.id, pr.user_id, u.workspace_id, u.email, u.disabled
         FROM password_resets pr JOIN users u ON u.id = pr.user_id
         WHERE pr.token_hash=? AND pr.used_at IS NULL AND pr.expires_at > ?`,
      )
      .get(tokenHash, now()) as
      | { id: string; user_id: string; workspace_id: string; email: string; disabled: number }
      | undefined;

    if (!row || row.disabled) {
      throw new HttpError(400, 'This reset link is invalid or has expired');
    }

    const passwordHash = await hashPassword(input.password);
    db.exec('BEGIN');
    try {
      // Opening the emailed link also proves that the address is theirs.
      db.prepare(
        'UPDATE users SET password_hash=?, must_change_password=0, email_verified=1 WHERE lower(email)=lower(?)',
      ).run(
        passwordHash,
        row.email,
      );
      db.prepare('UPDATE password_resets SET used_at=? WHERE id=?').run(now(), row.id);
      db.prepare(
        'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE lower(email)=lower(?))',
      ).run(row.email);
      db.prepare(
        'DELETE FROM password_resets WHERE user_id IN (SELECT id FROM users WHERE lower(email)=lower(?)) AND id != ?',
      ).run(row.email, row.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now() - 7 * 24 * 60 * 60_000);
    res.json({ ok: true });
  }),
);
