import { randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import { db, type UserRow } from './db.js';
import { decryptSecret, encryptSecret, hashToken, sha256 } from './crypto.js';
import { newId, now } from './util.js';

authenticator.options = { window: 1 };

export function generateSecret(): string {
  return authenticator.generateSecret();
}

export function otpauthUrl(email: string, secret: string): string {
  return authenticator.keyuri(email, 'Accord', secret);
}

export function verifyTotp(secret: string, code: string): boolean {
  try {
    return authenticator.check(code.replace(/\s+/g, ''), secret);
  } catch {
    return false;
  }
}

function normalizeRecovery(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function generateRecoveryCodes(userId: string): string[] {
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id=?').run(userId);
  const insert = db.prepare(
    'INSERT INTO mfa_recovery_codes (id,user_id,code_hash,used_at,created_at) VALUES (?,?,?,NULL,?)',
  );
  const codes: string[] = [];
  for (let index = 0; index < 10; index += 1) {
    const raw = randomBytes(5).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5)}`;
    codes.push(formatted);
    insert.run(newId(), userId, sha256(normalizeRecovery(formatted)), now());
  }
  return codes;
}

export function verifyRecoveryCode(userId: string, code: string): boolean {
  const normalized = normalizeRecovery(code);
  if (!normalized) return false;
  const hash = sha256(normalized);
  const row = db
    .prepare('SELECT id FROM mfa_recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL')
    .get(userId, hash) as { id: string } | undefined;
  if (!row) return false;
  db.prepare('UPDATE mfa_recovery_codes SET used_at=? WHERE id=?').run(now(), row.id);
  return true;
}

export function createMfaChallenge(userId: string): string {
  db.prepare('DELETE FROM mfa_challenges WHERE user_id=? OR expires_at < ?').run(userId, now());
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    'INSERT INTO mfa_challenges (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)',
  ).run(newId(), userId, hashToken(token), now() + 5 * 60_000, now());
  return token;
}

export function getMfaChallenge(
  token: string,
): { id: string; userId: string; user: UserRow } | null {
  const row = db
    .prepare(
      `SELECT c.id AS challenge_id, c.user_id AS challenge_user_id, u.*
       FROM mfa_challenges c JOIN users u ON u.id=c.user_id
       WHERE c.token_hash=? AND c.expires_at > ? AND u.disabled=0`,
    )
    .get(hashToken(token), now()) as (UserRow & { challenge_id: string; challenge_user_id: string }) | undefined;
  if (!row) return null;
  return { id: row.challenge_id, userId: row.challenge_user_id, user: row };
}

export function deleteMfaChallenge(id: string): void {
  db.prepare('DELETE FROM mfa_challenges WHERE id=?').run(id);
}

export function verifyUserMfa(user: UserRow, code: string): boolean {
  const secret = decryptSecret(user.totp_secret_enc);
  if (secret && verifyTotp(secret, code)) return true;
  return verifyRecoveryCode(user.id, code);
}

export function storePendingSecret(userId: string, secret: string): void {
  db.prepare('UPDATE users SET totp_secret_enc=?, totp_enabled=0 WHERE id=?').run(
    encryptSecret(secret),
    userId,
  );
}

export function enableMfa(userId: string): string[] {
  db.prepare('UPDATE users SET totp_enabled=1 WHERE id=?').run(userId);
  return generateRecoveryCodes(userId);
}

export function disableMfa(userId: string): void {
  db.prepare('UPDATE users SET totp_enabled=0, totp_secret_enc=NULL WHERE id=?').run(userId);
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id=?').run(userId);
  db.prepare('DELETE FROM mfa_challenges WHERE user_id=?').run(userId);
}

export function resetMfa(userId: string): void {
  disableMfa(userId);
}
