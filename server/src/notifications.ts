import { db, getChannel, getUserById, getWorkspaceById, type UserRow } from './db.js';
import { env } from './env.js';
import { getSmtpConfig, sendNotificationEmail } from './email.js';
import { sendPushToUser } from './push.js';
import { emitToUser } from './realtime.js';
import { newId, now, snippet } from './util.js';

export interface NotificationRow {
  id: string;
  workspace_id: string;
  user_id: string;
  actor_id: string | null;
  kind: string;
  title: string;
  body: string;
  channel_id: string | null;
  message_id: string | null;
  thread_id: string | null;
  read_at: number | null;
  created_at: number;
}

export interface NotificationPreferences {
  emailMentions: boolean;
  emailReplies: boolean;
  emailDrafts: boolean;
  emailAnswers: boolean;
  emailAnnouncements: boolean;
  pushMentions: boolean;
  pushReplies: boolean;
  pushDrafts: boolean;
  pushAnswers: boolean;
  pushAnnouncements: boolean;
  emailDigest: boolean;
  lastDigestAt: number | null;
}

export function getNotificationPreferences(userId: string): NotificationPreferences {
  const row = db
    .prepare('SELECT * FROM notification_preferences WHERE user_id=?')
    .get(userId) as
    | {
        email_mentions: number;
        email_replies: number;
        email_drafts: number;
        email_answers: number;
        email_announcements: number;
        push_mentions: number;
        push_replies: number;
        push_drafts: number;
        push_answers: number;
        push_announcements: number;
        email_digest: number;
        last_digest_at: number | null;
      }
    | undefined;
  if (!row) {
    return {
      emailMentions: false,
      emailReplies: false,
      emailDrafts: false,
      emailAnswers: false,
      emailAnnouncements: false,
      pushMentions: false,
      pushReplies: false,
      pushDrafts: false,
      pushAnswers: false,
      pushAnnouncements: false,
      emailDigest: false,
      lastDigestAt: null,
    };
  }
  return {
    emailMentions: Boolean(row.email_mentions),
    emailReplies: Boolean(row.email_replies),
    emailDrafts: Boolean(row.email_drafts),
    emailAnswers: Boolean(row.email_answers),
    emailAnnouncements: Boolean(row.email_announcements),
    pushMentions: Boolean(row.push_mentions),
    pushReplies: Boolean(row.push_replies),
    pushDrafts: Boolean(row.push_drafts),
    pushAnswers: Boolean(row.push_answers),
    pushAnnouncements: Boolean(row.push_announcements),
    emailDigest: Boolean(row.email_digest),
    lastDigestAt: row.last_digest_at,
  };
}

export function saveNotificationPreferences(
  userId: string,
  prefs: NotificationPreferences,
): NotificationPreferences {
  db.prepare(
    `INSERT INTO notification_preferences
      (user_id,email_mentions,email_replies,email_drafts,email_answers,email_announcements,
       push_mentions,push_replies,push_drafts,push_answers,push_announcements,email_digest,last_digest_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET
       email_mentions=excluded.email_mentions, email_replies=excluded.email_replies,
       email_drafts=excluded.email_drafts, email_answers=excluded.email_answers,
       email_announcements=excluded.email_announcements, push_mentions=excluded.push_mentions,
       push_replies=excluded.push_replies, push_drafts=excluded.push_drafts,
       push_answers=excluded.push_answers, push_announcements=excluded.push_announcements,
       email_digest=excluded.email_digest, last_digest_at=excluded.last_digest_at,
       updated_at=excluded.updated_at`,
  ).run(
    userId,
    prefs.emailMentions ? 1 : 0,
    prefs.emailReplies ? 1 : 0,
    prefs.emailDrafts ? 1 : 0,
    prefs.emailAnswers ? 1 : 0,
    prefs.emailAnnouncements ? 1 : 0,
    prefs.pushMentions ? 1 : 0,
    prefs.pushReplies ? 1 : 0,
    prefs.pushDrafts ? 1 : 0,
    prefs.pushAnswers ? 1 : 0,
    prefs.pushAnnouncements ? 1 : 0,
    prefs.emailDigest ? 1 : 0,
    prefs.lastDigestAt ?? null,
    now(),
  );
  return getNotificationPreferences(userId);
}

function categoryFor(kind: string): 'mentions' | 'replies' | 'drafts' | 'answers' | 'announcements' | null {
  if (kind === 'mention') return 'mentions';
  if (kind === 'thread_reply') return 'replies';
  if (kind === 'ai_draft' || kind === 'question' || kind === 'question_waiting' || kind === 'answer_feedback') return 'drafts';
  if (kind === 'answer') return 'answers';
  if (kind === 'announcement') return 'announcements';
  return null;
}

function notificationUrl(row: NotificationRow): string {
  const base = env.appOrigin || `http://localhost:${env.port}`;
  if (!row.channel_id) return base;
  const params = new URLSearchParams();
  params.set('c', row.channel_id);
  if (row.thread_id) params.set('t', row.thread_id);
  return `${base}/#${params.toString()}`;
}

async function deliverExternal(row: NotificationRow): Promise<void> {
  const category = categoryFor(row.kind);
  if (!category) return;
  const user = getUserById(row.user_id);
  if (!user || user.disabled) return;
  const prefs = getNotificationPreferences(row.user_id);
  const emailEnabled =
    category === 'mentions'
      ? prefs.emailMentions
      : category === 'replies'
        ? prefs.emailReplies
        : category === 'drafts'
          ? prefs.emailDrafts
          : category === 'answers'
            ? prefs.emailAnswers
            : prefs.emailAnnouncements;
  const pushEnabled =
    category === 'mentions'
      ? prefs.pushMentions
      : category === 'replies'
        ? prefs.pushReplies
        : category === 'drafts'
          ? prefs.pushDrafts
          : category === 'answers'
            ? prefs.pushAnswers
            : prefs.pushAnnouncements;

  const workspace = getWorkspaceById(row.workspace_id);
  if (!workspace) return;
  const url = notificationUrl(row);

  if (emailEnabled) {
    const config = getSmtpConfig(workspace.id);
    if (config?.enabled && config.host && config.fromEmail) {
      try {
        await sendNotificationEmail(config, user.email, {
          title: row.title,
          body: row.body || 'Open Accord to view this notification.',
          url,
        });
      } catch (error) {
        console.warn('[accord] notification email failed:', (error as Error).message);
      }
    }
  }

  if (pushEnabled) {
    await sendPushToUser(row.user_id, {
      title: row.title,
      body: row.body || 'Open Accord to view this notification.',
      url,
      tag: `${row.kind}:${row.message_id ?? row.id}`,
    });
  }
}

export function serializeNotification(row: NotificationRow) {
  const actor = row.actor_id
    ? (db.prepare('SELECT id, name, avatar FROM users WHERE id=?').get(row.actor_id) as
        | Pick<UserRow, 'id' | 'name' | 'avatar'>
        | undefined)
    : undefined;
  const channel = row.channel_id ? getChannel(row.channel_id) : undefined;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    channelId: row.channel_id,
    messageId: row.message_id,
    threadId: row.thread_id,
    readAt: row.read_at,
    createdAt: row.created_at,
    actor: actor ? { id: actor.id, name: actor.name, avatar: actor.avatar } : null,
    channelName: channel?.name ?? null,
  };
}

export function createNotification(input: {
  workspaceId: string;
  userId: string;
  actorId?: string | null;
  kind: string;
  title: string;
  body?: string;
  channelId?: string | null;
  messageId?: string | null;
  threadId?: string | null;
}): void {
  if (input.actorId && input.actorId === input.userId) return;
  const id = newId();
  const createdAt = now();
  db.prepare(
    `INSERT INTO notifications
      (id,workspace_id,user_id,actor_id,kind,title,body,channel_id,message_id,thread_id,read_at,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?)`,
  ).run(
    id,
    input.workspaceId,
    input.userId,
    input.actorId ?? null,
    input.kind,
    input.title,
    input.body ?? '',
    input.channelId ?? null,
    input.messageId ?? null,
    input.threadId ?? null,
    createdAt,
  );
  const row = db.prepare('SELECT * FROM notifications WHERE id=?').get(id) as unknown as NotificationRow;
  emitToUser(input.userId, 'notification:new', serializeNotification(row));
  void deliverExternal(row);
}

export function notifyMentions(options: {
  workspaceId: string;
  userIds: string[];
  actorId: string | null;
  actorName: string;
  channelId: string;
  messageId: string;
  body: string;
}): void {
  for (const userId of new Set(options.userIds)) {
    if (userId === options.actorId) continue;
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'mention',
      title: `${options.actorName} mentioned you`,
      body: snippet(options.body, 180),
      channelId: options.channelId,
      messageId: options.messageId,
      threadId: null,
    });
  }
}

export function notifyBroadcast(options: {
  workspaceId: string;
  userIds: string[];
  actorId: string | null;
  actorName: string;
  channelId: string;
  channelName: string;
  messageId: string;
  body: string;
  scope: 'channel' | 'here' | 'all';
}): void {
  for (const userId of new Set(options.userIds)) {
    if (userId === options.actorId) continue;
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'mention',
      title: `${options.actorName} used @${options.scope} in #${options.channelName}`,
      body: snippet(options.body, 180),
      channelId: options.channelId,
      messageId: options.messageId,
      threadId: null,
    });
  }
}

export function notifyThreadParticipants(options: {
  workspaceId: string;
  userIds: string[];
  actorId: string;
  actorName: string;
  channelId: string;
  channelName: string;
  parentId: string;
  replyId: string;
  body: string;
}): void {
  for (const userId of new Set(options.userIds)) {
    if (userId === options.actorId) continue;
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'thread_reply',
      title: `New reply in #${options.channelName}`,
      body: `${options.actorName}: ${snippet(options.body, 180)}`,
      channelId: options.channelId,
      messageId: options.replyId,
      threadId: options.parentId,
    });
  }
}

export function notifyNewQuestion(options: {
  workspaceId: string;
  adminIds: string[];
  actorId: string | null;
  actorName: string;
  channelId: string;
  channelName: string;
  messageId: string;
  body: string;
}): void {
  for (const userId of new Set(options.adminIds)) {
    if (userId === options.actorId) continue;
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'question',
      title: `New question in #${options.channelName}`,
      body: `${options.actorName}: ${snippet(options.body, 180)}`,
      channelId: options.channelId,
      messageId: options.messageId,
      threadId: options.messageId,
    });
  }
}

export function notifyDraftReady(options: {
  workspaceId: string;
  adminIds: string[];
  actorId: string | null;
  channelId: string;
  channelName: string;
  questionMessageId: string;
  questionText: string;
  reused?: boolean;
}): void {
  for (const userId of new Set(options.adminIds)) {
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'ai_draft',
      title: options.reused ? `Reusable answer ready in #${options.channelName}` : `AI draft ready in #${options.channelName}`,
      body: options.reused
        ? 'A previously approved answer matched a new question. Review before publishing.'
        : snippet(options.questionText, 180),
      channelId: options.channelId,
      messageId: options.questionMessageId,
      threadId: options.questionMessageId,
    });
  }
}

export function notifyAnswerPublished(options: {
  workspaceId: string;
  askerId: string;
  actorId: string;
  channelId: string;
  channelName: string;
  questionMessageId: string;
  body: string;
}): void {
  createNotification({
    workspaceId: options.workspaceId,
    userId: options.askerId,
    actorId: options.actorId,
    kind: 'answer',
    title: `Your question in #${options.channelName} was answered`,
    body: snippet(options.body, 200),
    channelId: options.channelId,
    messageId: options.questionMessageId,
    threadId: options.questionMessageId,
  });
}

export function notifyAnnouncement(options: {
  workspaceId: string;
  userIds: string[];
  actorId: string;
  channelId: string;
  channelName: string;
  messageId: string;
  body: string;
}): void {
  for (const userId of new Set(options.userIds)) {
    if (userId === options.actorId) continue;
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'announcement',
      title: `Announcement in #${options.channelName}`,
      body: snippet(options.body, 200),
      channelId: options.channelId,
      messageId: options.messageId,
      threadId: null,
    });
  }
}

export function notifyNegativeFeedback(options: {
  workspaceId: string;
  adminIds: string[];
  actorId: string;
  channelId: string;
  channelName: string;
  answerMessageId: string;
  threadId: string | null;
  comment?: string;
}): void {
  for (const userId of new Set(options.adminIds)) {
    createNotification({
      workspaceId: options.workspaceId,
      userId,
      actorId: options.actorId,
      kind: 'answer_feedback',
      title: `An AI answer in #${options.channelName} was marked not helpful`,
      body: options.comment?.trim() || 'Review the answer and consider adding missing knowledge-base material.',
      channelId: options.channelId,
      messageId: options.answerMessageId,
      threadId: options.threadId,
    });
  }
}
