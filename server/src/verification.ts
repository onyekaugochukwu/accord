import { randomBytes } from 'node:crypto';
import { db, getWorkspaceById, getUserById } from './db.js';
import { env } from './env.js';
import { hashToken } from './crypto.js';
import { getSmtpConfig, sendNotificationEmail } from './email.js';
import { newId, now } from './util.js';

const TTL = 24 * 60 * 60 * 1000;

export async function sendVerificationForUser(userId: string): Promise<boolean> {
  const user = getUserById(userId);
  if (!user || user.email_verified) return false;
  const workspace = getWorkspaceById(user.workspace_id);
  if (!workspace) return false;
  const config = getSmtpConfig(workspace.id);
  if (!config?.enabled || !config.host || !config.fromEmail) return false;

  db.prepare('DELETE FROM email_verifications WHERE user_id=?').run(userId);
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    'INSERT INTO email_verifications (id,user_id,token_hash,expires_at,used_at,created_at) VALUES (?,?,?,?,NULL,?)',
  ).run(newId(), userId, hashToken(token), now() + TTL, now());

  const base = env.appOrigin || `http://localhost:${env.port}`;
  const url = `${base}/verify-email?token=${encodeURIComponent(token)}`;
  try {
    await sendNotificationEmail(config, user.email, {
      title: `Verify your ${workspace.name} email`,
      body: 'Confirm this email address to finish setting up your Accord account. This link expires in 24 hours.',
      url,
    });
    return true;
  } catch (error) {
    console.warn('[accord] verification email failed:', (error as Error).message);
    return false;
  }
}

export function verifyEmailToken(token: string): boolean {
  const row = db
    .prepare(
      `SELECT ev.id, ev.user_id FROM email_verifications ev
       JOIN users u ON u.id=ev.user_id
       WHERE ev.token_hash=? AND ev.used_at IS NULL AND ev.expires_at > ? AND u.disabled=0`,
    )
    .get(hashToken(token), now()) as { id: string; user_id: string } | undefined;
  if (!row) return false;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(row.user_id);
    db.prepare('UPDATE email_verifications SET used_at=? WHERE id=?').run(now(), row.id);
    db.prepare('DELETE FROM email_verifications WHERE user_id=? AND id != ?').run(row.user_id, row.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return true;
}
