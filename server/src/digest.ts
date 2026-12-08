import { db, getChannel, getWorkspaceById, getUserById } from './db.js';
import { env } from './env.js';
import { getSmtpConfig, sendNotificationEmail } from './email.js';
import { canAccessChannel, isReviewerRole } from './access.js';
import { getNotificationPreferences } from './notifications.js';
import { now } from './util.js';

export async function sendDigestForUser(userId: string, force = false): Promise<boolean> {
  const user = getUserById(userId);
  if (!user || user.disabled) return false;
  const workspace = getWorkspaceById(user.workspace_id);
  if (!workspace) return false;
  if (!isReviewerRole(user.role, user.can_review)) return false;
  const config = getSmtpConfig(workspace.id);
  if (!config?.enabled || !config.host || !config.fromEmail) return false;

  const draftRows = db
    .prepare(
      `SELECT channel_id FROM ai_drafts
       WHERE workspace_id=? AND status IN ('drafting','ready','claimed')`,
    )
    .all(workspace.id) as { channel_id: string }[];
  let drafts = 0;
  for (const row of draftRows) {
    const channel = getChannel(row.channel_id);
    if (channel && canAccessChannel(channel, user.id)) drafts += 1;
  }

  const questionRows = db
    .prepare(
      `SELECT m.channel_id FROM messages m JOIN channels c ON c.id=m.channel_id
       WHERE c.workspace_id=? AND m.deleted_at IS NULL AND m.question_state='open'`,
    )
    .all(workspace.id) as { channel_id: string }[];
  let questions = 0;
  for (const row of questionRows) {
    const channel = getChannel(row.channel_id);
    if (channel && canAccessChannel(channel, user.id)) questions += 1;
  }

  if (!drafts && !questions && !force) return false;

  const base = env.appOrigin || `http://localhost:${env.port}`;
  try {
    await sendNotificationEmail(config, user.email, {
      title: 'Accord review digest',
      body: `${drafts} AI draft${drafts === 1 ? '' : 's'} awaiting review and ${questions} open question${questions === 1 ? '' : 's'}.`,
      url: base,
    });
  } catch (error) {
    console.warn('[accord] digest email failed:', (error as Error).message);
    return false;
  }

  db.prepare(
    `INSERT INTO notification_preferences (user_id,email_digest,last_digest_at,updated_at)
     VALUES (?,1,?,?)
     ON CONFLICT(user_id) DO UPDATE SET last_digest_at=excluded.last_digest_at,
       updated_at=excluded.updated_at`,
  ).run(userId, now(), now());
  return true;
}

let started = false;

export function startDigestScheduler(): void {
  if (started) return;
  started = true;
  const tick = () => {
    try {
      const rows = db
        .prepare(
          `SELECT np.user_id FROM notification_preferences np
           JOIN users u ON u.id=np.user_id
           WHERE np.email_digest=1 AND u.disabled=0
             AND (u.role='admin' OR u.can_review=1)
             AND (np.last_digest_at IS NULL OR np.last_digest_at < ?)`,
        )
        .all(now() - 24 * 60 * 60 * 1000) as { user_id: string }[];
      for (const row of rows) void sendDigestForUser(row.user_id);
    } catch (error) {
      console.warn('[accord] digest sweep failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 5 * 60_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
