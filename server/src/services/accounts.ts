import { randomBytes } from 'node:crypto';
import { hashToken } from '../crypto.js';
import { db, getWorkspaceById } from '../db.js';
import { getSmtpConfig, sendWelcomeEmail } from '../email.js';
import { sweepStoredFiles } from '../files.js';
import { createNotification } from '../notifications.js';
import { emitNotice } from '../realtime.js';
import { normalizeUsername, suggestUsername, usernameProblem } from '../usernames.js';
import { HttpError, newId, now } from '../util.js';

const AVATARS = [
  '#e8912d,#c2410c',
  '#7c5cff,#4c1d95',
  '#36c5f0,#1d6fa3',
  '#2eb67d,#0f7a52',
  '#e01e5a,#9d1238',
  '#f2ab27,#b45309',
  '#8b5cf6,#6d28d9',
  '#14b8a6,#0f766e',
];

const WELCOME_LINK_DAYS = 7;

export function emailTaken(workspaceId: string, email: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM users WHERE workspace_id=? AND lower(email)=lower(?)').get(workspaceId, email),
  );
}

function usernameTaken(workspaceId: string, username: string, exceptUserId = ''): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM users WHERE workspace_id=? AND username=? AND id != ?')
      .get(workspaceId, username, exceptUserId),
  );
}

/** Returns the username in its stored form, or explains why it cannot be used. */
export function claimableUsername(workspaceId: string, value: string, name: string, userId = ''): string {
  const username = normalizeUsername(value);
  const problem = usernameProblem(username);
  if (problem) throw new HttpError(400, problem);
  if (usernameTaken(workspaceId, username, userId)) {
    const free = suggestUsername(name, (candidate) => usernameTaken(workspaceId, candidate, userId));
    throw new HttpError(409, `@${username} is already taken. @${free} is free`);
  }
  return username;
}

/** Gives a new account a free username based on its name. */
export function assignUsername(workspaceId: string, userId: string, name: string): void {
  const username = suggestUsername(name, (candidate) => usernameTaken(workspaceId, candidate));
  db.prepare('UPDATE users SET username=? WHERE id=?').run(username, userId);
}

/**
 * Creates one account. It can read public channels straight away; a private channel needs an
 * invitation or a group. Check `emailTaken` first, with no await in between.
 */
export function addAccount(input: {
  workspaceId: string;
  email: string;
  name: string;
  passwordHash: string;
  username?: string;
  role?: 'admin' | 'moderator' | 'member';
  locale?: string;
  mustChangePassword?: boolean;
}): string {
  const { total } = db
    .prepare('SELECT COUNT(*) AS total FROM users WHERE workspace_id=?')
    .get(input.workspaceId) as { total: number };
  const id = newId();
  const at = now();
  db.prepare(
    `INSERT INTO users
      (id,workspace_id,email,name,password_hash,role,can_review,avatar,locale,must_change_password,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.workspaceId,
    input.email.toLowerCase(),
    input.name.slice(0, 80),
    input.passwordHash,
    input.role === 'admin' ? 'admin' : 'member',
    input.role === 'moderator' ? 1 : 0,
    AVATARS[Number(total) % AVATARS.length]!,
    input.locale || 'en',
    input.mustChangePassword ? 1 : 0,
    at,
  );
  if (input.username) db.prepare('UPDATE users SET username=? WHERE id=?').run(input.username, id);
  else assignUsername(input.workspaceId, id, input.name);
  // These rows only remember what has been read, so older messages do not all count as unread.
  db.prepare(
    `INSERT OR IGNORE INTO channel_members (channel_id,user_id,last_read_at)
     SELECT id, ?, ? FROM channels
     WHERE workspace_id=? AND type='channel' AND is_private=0 AND deleted_at IS NULL`,
  ).run(id, at, input.workspaceId);
  return id;
}

export function canSendWelcome(workspaceId: string): boolean {
  const config = getSmtpConfig(workspaceId);
  return Boolean(config?.enabled && config.host && config.fromEmail);
}

/** Emails each person a link to choose their own password, then tells the admin how it went. */
export async function sendWelcomeEmails(input: {
  workspaceId: string;
  adminId: string;
  origin: string;
  people: { id: string; name: string; email: string }[];
}): Promise<void> {
  const config = getSmtpConfig(input.workspaceId);
  const workspace = getWorkspaceById(input.workspaceId);
  if (!config || !workspace) return;
  const failed: string[] = [];
  for (const person of input.people) {
    const token = randomBytes(32).toString('base64url');
    try {
      db.prepare('DELETE FROM password_resets WHERE user_id=?').run(person.id);
      db.prepare(
        'INSERT INTO password_resets (id,user_id,token_hash,expires_at,used_at,created_at) VALUES (?,?,?,?,NULL,?)',
      ).run(newId(), person.id, hashToken(token), now() + WELCOME_LINK_DAYS * 24 * 60 * 60_000, now());
      await sendWelcomeEmail({
        config,
        to: person.email,
        name: person.name,
        workspaceName: workspace.name,
        url: `${input.origin}/reset-password?token=${encodeURIComponent(token)}`,
        days: WELCOME_LINK_DAYS,
      });
    } catch (error) {
      failed.push(person.email);
      console.warn('[accord] welcome email failed:', (error as Error).message);
    }
  }
  const sent = input.people.length - failed.length;
  if (failed.length) {
    createNotification({
      workspaceId: input.workspaceId,
      userId: input.adminId,
      kind: 'welcome_email',
      title: `${failed.length} of ${input.people.length} welcome emails could not be sent`,
      body: `Not sent to: ${failed.slice(0, 20).join(', ')}${failed.length > 20 ? ` and ${failed.length - 20} more` : ''}`,
    });
  } else {
    emitNotice(input.adminId, { text: `${sent} welcome ${sent === 1 ? 'email' : 'emails'} sent.`, kind: 'success' });
  }
}

/**
 * Permanently removes a person's details and sign-in. Their messages stay under "Deleted member"
 * so conversations still make sense, unless `withMessages` is set.
 */
export function eraseAccount(userId: string, withMessages: boolean): void {
  db.exec('BEGIN');
  try {
    if (withMessages) {
      db.prepare(
        "UPDATE messages SET body='', deleted_at=? WHERE user_id=? AND kind='user' AND deleted_at IS NULL",
      ).run(now(), userId);
    }
    for (const table of [
      'sessions',
      'group_members',
      'channel_prefs',
      'password_resets',
      'email_verifications',
      'mfa_challenges',
      'mfa_recovery_codes',
      'notification_preferences',
      'push_subscriptions',
      'study_progress',
      'study_practice',
      'notifications',
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(userId);
    }
    // Notifications other people received can contain this person's name.
    db.prepare('DELETE FROM notifications WHERE actor_id=?').run(userId);
    db.prepare(
      `DELETE FROM channel_members WHERE user_id=?
         AND channel_id IN (SELECT id FROM channels WHERE type='channel')`,
    ).run(userId);
    db.prepare(
      `UPDATE users SET email='deleted-' || id || '@accord.invalid', name='Deleted member', username=NULL, password_hash='*',
         avatar='#8d8d8d,#5c5c5c', role='member', can_review=0, disabled=1, deleted_at=?,
         totp_enabled=0, totp_secret_enc=NULL, must_change_password=0
       WHERE id=?`,
    ).run(now(), userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (withMessages) sweepStoredFiles();
}
