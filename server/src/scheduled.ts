import { db, getChannel, getUserById } from './db.js';
import { insertMessage } from './services/messages.js';
import { channelMemberIds } from './access.js';
import { notifyAnnouncement } from './notifications.js';
import { now } from './util.js';

function processDue(): void {
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_messages WHERE status='pending' AND scheduled_at <= ?
       ORDER BY scheduled_at ASC LIMIT 20`,
    )
    .all(now()) as unknown as {
    id: string;
    workspace_id: string;
    channel_id: string;
    user_id: string;
    body: string;
    scheduled_at: number;
  }[];

  for (const row of rows) {
    const channel = getChannel(row.channel_id);
    const user = getUserById(row.user_id);
    if (!channel?.is_announcements || !user || user.disabled || user.role !== 'admin') {
      db.prepare("UPDATE scheduled_messages SET status='failed' WHERE id=?").run(row.id);
      continue;
    }
    try {
      const message = insertMessage({
        channelId: channel.id,
        userId: user.id,
        body: row.body,
        kind: 'user',
      });
      notifyAnnouncement({
        workspaceId: row.workspace_id,
        userIds: channelMemberIds(channel),
        actorId: user.id,
        channelId: channel.id,
        channelName: channel.name,
        messageId: message.id,
        body: row.body,
      });
      db.prepare(
        "UPDATE scheduled_messages SET status='sent', sent_message_id=? WHERE id=?",
      ).run(message.id, row.id);
    } catch (error) {
      console.warn('[accord] scheduled announcement failed:', (error as Error).message);
      db.prepare("UPDATE scheduled_messages SET status='failed' WHERE id=?").run(row.id);
    }
  }
}

let started = false;

export function startScheduledMessageScheduler(): void {
  if (started) return;
  started = true;
  setTimeout(() => {
    try {
      processDue();
      setInterval(() => {
        try {
          processDue();
        } catch (error) {
          console.warn('[accord] scheduled message sweep failed:', (error as Error).message);
        }
      }, 30_000).unref();
    } catch (error) {
      console.warn('[accord] scheduled message sweep failed:', (error as Error).message);
    }
  }, 5_000).unref();
}
