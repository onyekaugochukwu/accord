import { db, getChannel, type UserRow } from '../db.js';
import { emitToChannel } from '../realtime.js';
import { newId, now, safeJson } from '../util.js';

export interface MessageRow {
  id: string;
  channel_id: string;
  user_id: string;
  thread_parent_id: string | null;
  body: string;
  kind: 'user' | 'ai_answer' | 'system';
  metadata: string;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
  question_state: string | null;
  question_resolved_at: number | null;
  question_resolved_by: string | null;
  anonymous: number;
}

export interface AttachmentInput {
  name: string;
  mime?: string;
  size?: number;
  sha256?: string;
  relayId?: string;
  relayKey?: string;
  relayIv?: string;
  relayExpiresAt?: number;
}

export interface SerializedMessage {
  id: string;
  channelId: string;
  userId: string;
  body: string;
  kind: string;
  metadata: Record<string, unknown>;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  threadParentId: string | null;
  author: { id: string; name: string; avatar: string; role: string } | null;
  attachments: {
    id: string;
    name: string;
    mime: string;
    size: number;
    sha256: string | null;
    localOnly: boolean;
    relayId: string | null;
    relayKey: string | null;
    relayIv: string | null;
    relayExpiresAt: number | null;
  }[];
  reactions: { emoji: string; count: number; me: boolean }[];
  replyCount: number;
  lastReplyAt: number | null;
  questionState: string | null;
  questionResolvedAt: number | null;
  anonymous: boolean;
  pinned: boolean;
  feedback: { helpful: number; notHelpful: number; mine: boolean | null } | null;
  acknowledgements: { count: number; mine: boolean } | null;
}

const placeholders = (count: number) => new Array(count).fill('?').join(',');

export function hydrateMessages(rows: MessageRow[], viewerId: string): SerializedMessage[] {
  if (!rows.length) return [];
  const messageIds = rows.map((row) => row.id);
  const userIds = [...new Set(rows.map((row) => row.user_id))];
  const topLevelIds = rows.filter((row) => !row.thread_parent_id).map((row) => row.id);

  const users = new Map<string, UserRow>();
  if (userIds.length) {
    const found = db
      .prepare(`SELECT * FROM users WHERE id IN (${placeholders(userIds.length)})`)
      .all(...userIds) as unknown as UserRow[];
    for (const user of found) users.set(user.id, user);
  }

  const reactionRows = db
    .prepare(
      `SELECT message_id, emoji, COUNT(*) AS count,
              MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS me
       FROM reactions WHERE message_id IN (${placeholders(messageIds.length)})
       GROUP BY message_id, emoji ORDER BY MIN(created_at)`,
    )
    .all(viewerId, ...messageIds) as { message_id: string; emoji: string; count: number; me: number }[];
  const reactionsByMessage = new Map<string, { emoji: string; count: number; me: boolean }[]>();
  for (const row of reactionRows) {
    const list = reactionsByMessage.get(row.message_id) ?? [];
    list.push({ emoji: row.emoji, count: Number(row.count), me: Boolean(row.me) });
    reactionsByMessage.set(row.message_id, list);
  }

  const attachmentRows = db
    .prepare(
      `SELECT * FROM message_attachments WHERE message_id IN (${placeholders(messageIds.length)})`,
    )
    .all(...messageIds) as {
    id: string;
    message_id: string;
    name: string;
    mime: string;
    size: number;
    sha256: string | null;
    local_only: number;
    relay_id: string | null;
    relay_key: string | null;
    relay_iv: string | null;
    relay_expires_at: number | null;
  }[];
  const attachmentsByMessage = new Map<string, SerializedMessage['attachments']>();
  for (const row of attachmentRows) {
    const list = attachmentsByMessage.get(row.message_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      mime: row.mime,
      size: Number(row.size),
      sha256: row.sha256,
      localOnly: Boolean(row.local_only),
      relayId: row.relay_id,
      relayKey: row.relay_key,
      relayIv: row.relay_iv,
      relayExpiresAt: row.relay_expires_at,
    });
    attachmentsByMessage.set(row.message_id, list);
  }

  const replyStats = new Map<string, { count: number; last: number }>();
  if (topLevelIds.length) {
    const stats = db
      .prepare(
        `SELECT thread_parent_id, COUNT(*) AS count, MAX(created_at) AS last
         FROM messages WHERE thread_parent_id IN (${placeholders(topLevelIds.length)})
           AND deleted_at IS NULL
         GROUP BY thread_parent_id`,
      )
      .all(...topLevelIds) as { thread_parent_id: string; count: number; last: number }[];
    for (const row of stats) replyStats.set(row.thread_parent_id, { count: Number(row.count), last: Number(row.last) });
  }

  const feedbackRows = db
    .prepare(
      `SELECT message_id,
              SUM(CASE WHEN helpful=1 THEN 1 ELSE 0 END) AS helpful,
              SUM(CASE WHEN helpful=0 THEN 1 ELSE 0 END) AS not_helpful,
              MAX(CASE WHEN user_id=? THEN helpful ELSE NULL END) AS mine
       FROM answer_feedback WHERE message_id IN (${placeholders(messageIds.length)})
       GROUP BY message_id`,
    )
    .all(viewerId, ...messageIds) as unknown as {
    message_id: string;
    helpful: number;
    not_helpful: number;
    mine: number | null;
  }[];
  const feedbackByMessage = new Map<
    string,
    { helpful: number; notHelpful: number; mine: boolean | null }
  >();
  for (const row of feedbackRows) {
    feedbackByMessage.set(row.message_id, {
      helpful: Number(row.helpful) || 0,
      notHelpful: Number(row.not_helpful) || 0,
      mine: row.mine === null ? null : Boolean(row.mine),
    });
  }

  const pinRows = db
    .prepare(`SELECT message_id FROM pinned_messages WHERE message_id IN (${placeholders(messageIds.length)})`)
    .all(...messageIds) as unknown as { message_id: string }[];
  const pinned = new Set(pinRows.map((row) => row.message_id));

  const ackRows = db
    .prepare(
      `SELECT message_id, COUNT(*) AS count,
              MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine
       FROM announcement_acks WHERE message_id IN (${placeholders(messageIds.length)})
       GROUP BY message_id`,
    )
    .all(viewerId, ...messageIds) as unknown as {
    message_id: string;
    count: number;
    mine: number;
  }[];
  const ackByMessage = new Map<string, { count: number; mine: boolean }>();
  for (const row of ackRows) {
    ackByMessage.set(row.message_id, { count: Number(row.count) || 0, mine: Boolean(row.mine) });
  }

  return rows.map((row) => {
    const user = users.get(row.user_id);
    const reply = replyStats.get(row.id);
    return {
      id: row.id,
      channelId: row.channel_id,
      userId: row.anonymous ? 'anonymous' : row.user_id,
      body: row.body,
      kind: row.kind,
      metadata: safeJson<Record<string, unknown>>(row.metadata, {}),
      createdAt: row.created_at,
      editedAt: row.edited_at,
      deletedAt: row.deleted_at,
      threadParentId: row.thread_parent_id,
      author: row.anonymous
        ? { id: 'anonymous', name: 'Anonymous', avatar: '#6b7280,#374151', role: 'member' }
        : user
          ? { id: user.id, name: user.name, avatar: user.avatar, role: user.role }
          : null,
      attachments: attachmentsByMessage.get(row.id) ?? [],
      reactions: reactionsByMessage.get(row.id) ?? [],
      replyCount: reply?.count ?? 0,
      lastReplyAt: reply?.last ?? null,
      questionState: row.question_state,
      questionResolvedAt: row.question_resolved_at,
      anonymous: Boolean(row.anonymous),
      pinned: pinned.has(row.id),
      feedback: row.kind === 'ai_answer' ? feedbackByMessage.get(row.id) ?? { helpful: 0, notHelpful: 0, mine: null } : null,
      acknowledgements: ackByMessage.get(row.id) ?? null,
    };
  });
}

export function getMessageRow(id: string): MessageRow | undefined {
  return db.prepare('SELECT * FROM messages WHERE id=?').get(id) as MessageRow | undefined;
}

export function insertMessage(input: {
  channelId: string;
  userId: string;
  body: string;
  threadParentId?: string | null;
  kind?: 'user' | 'ai_answer' | 'system';
  metadata?: Record<string, unknown>;
  attachments?: AttachmentInput[];
  anonymous?: boolean;
}): SerializedMessage {
  const id = newId();
  const createdAt = now();
  const channel = getChannel(input.channelId);
  const questionState = channel?.is_questions && !input.threadParentId ? 'open' : null;
  db.prepare(
    `INSERT INTO messages
      (id,channel_id,user_id,thread_parent_id,body,kind,metadata,created_at,question_state,anonymous)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.channelId,
    input.userId,
    input.threadParentId ?? null,
    input.body,
    input.kind ?? 'user',
    JSON.stringify(input.metadata ?? {}),
    createdAt,
    questionState,
    input.anonymous ? 1 : 0,
  );

  if (input.attachments?.length) {
    const insertAttachment = db.prepare(
      `INSERT INTO message_attachments
        (id,message_id,name,mime,size,sha256,local_only,relay_id,relay_key,relay_iv,relay_expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const attachment of input.attachments.slice(0, 5)) {
      const relayed = Boolean(attachment.relayId);
      insertAttachment.run(
        newId(),
        id,
        String(attachment.name || 'file').slice(0, 200),
        String(attachment.mime || '').slice(0, 120),
        Math.max(0, Number(attachment.size) || 0),
        attachment.sha256 ? String(attachment.sha256).slice(0, 128) : null,
        relayed ? 0 : 1,
        attachment.relayId ?? null,
        attachment.relayKey ?? null,
        attachment.relayIv ?? null,
        attachment.relayExpiresAt ?? null,
      );
    }
  }

  db.prepare(
    `INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)
     ON CONFLICT(channel_id,user_id) DO UPDATE SET last_read_at=excluded.last_read_at`,
  ).run(input.channelId, input.userId, createdAt);

  let answeredQuestionId: string | null = null;
  if (input.threadParentId) {
    const transition = db
      .prepare(
        `UPDATE messages SET question_state='answered'
         WHERE id=? AND question_state='open' AND deleted_at IS NULL`,
      )
      .run(input.threadParentId);
    if (Number(transition.changes) > 0) answeredQuestionId = input.threadParentId;
  }

  const row = getMessageRow(id)!;
  const [message] = hydrateMessages([row], '');
  if (!message) throw new Error('Failed to hydrate message');
  emitToChannel(input.channelId, 'message:new', message);
  if (answeredQuestionId) {
    emitToChannel(input.channelId, 'question:update', {
      messageId: answeredQuestionId,
      questionState: 'answered',
      questionResolvedAt: null,
    });
  }
  return message;
}

export function setLastRead(channelId: string, userId: string, at = now()): void {
  db.prepare(
    `INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)
     ON CONFLICT(channel_id,user_id) DO UPDATE SET last_read_at=excluded.last_read_at`,
  ).run(channelId, userId, at);
}
