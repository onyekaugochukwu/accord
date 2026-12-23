/**
 * The AI tutor: each student's private chat with the workspace's AI member. Answers are instant and marked
 * as not checked by a tutor. "Ask a tutor" sends the question, with the AI's answer, to the review queue.
 * Staff (admins and reviewers) can read every tutor chat; students are told so in the chat.
 */
import { db, getBotUser, getChannel, getUserById, getWorkspace, workspaceSettings, type ChannelRow, type UserRow } from '../db.js';
import { recordUsage } from '../limits.js';
import { emitNotice, emitToChannel, emitToUser, joinUsersToChannel } from '../realtime.js';
import { notifyDraftReady } from '../notifications.js';
import { audit } from '../audit.js';
import { reviewerIds } from '../access.js';
import { hybridSearch } from '../search.js';
import { HttpError, newId, now, redactPii, safeJson } from '../util.js';
import { getMessageRow, hydrateMessages, insertMessage } from '../services/messages.js';
import { chatCompleteWithFallback, embedOne, getProviderConfig, type ChatMessage } from './providers.js';
import { MATH_FORMAT_RULE, emitDraftById, sourceList } from './draft.js';
import { webSearch, type WebSearchMode } from './websearch.js';
import { webSearchForAnswer } from './web-rules.js';

export interface TutorSettings {
  enabled: boolean;
  personality: string;
  /** Knowledge-base tags the tutor may search. Empty means every document. */
  kbScopes: string[];
  /** AI answers per student per rolling 24 hours. 0 means no limit. */
  dailyLimit: number;
  /** Overrides the workspace chat model for the tutor only. Empty uses the workspace model. */
  model: string;
  /** Web search for tutor answers: off (the default: course material only), the workspace's setting, or on. */
  webSearch: WebSearchMode;
  /** Sites the tutor may search. They narrow the workspace's list. */
  webDomains: string[];
  /** Web searches per student per rolling 24 hours. 0 means no cap. */
  webDailyLimit: number;
}

export const defaultTutorSettings: TutorSettings = {
  enabled: false,
  personality:
    'Patient and encouraging. Explain step by step in plain words, use small worked examples, and end by checking that the student followed.',
  kbScopes: [],
  dailyLimit: 30,
  model: '',
  webSearch: 'off',
  webDomains: [],
  webDailyLimit: 5,
};

const DAY = 24 * 60 * 60_000;

export function tutorSettings(workspaceId: string): TutorSettings {
  const row = db.prepare('SELECT settings FROM tutor_settings WHERE workspace_id=?').get(workspaceId) as
    | { settings: string }
    | undefined;
  return { ...defaultTutorSettings, ...safeJson<Partial<TutorSettings>>(row?.settings ?? '{}', {}) };
}

export function saveTutorSettings(workspaceId: string, next: TutorSettings): void {
  db.prepare(
    `INSERT INTO tutor_settings (workspace_id,settings,updated_at) VALUES (?,?,?)
     ON CONFLICT(workspace_id) DO UPDATE SET settings=excluded.settings, updated_at=excluded.updated_at`,
  ).run(workspaceId, JSON.stringify(next), now());
}

/** The student's tutor chat, made on first use. Its members are the student and the AI member. */
export function tutorChatFor(user: Pick<UserRow, 'id' | 'workspace_id'>): ChannelRow {
  const bot = getBotUser(user.workspace_id);
  if (!bot) throw new HttpError(400, 'This workspace has no AI member');
  const key = `tutor:${user.id}`;
  const found = db
    .prepare("SELECT id FROM channels WHERE workspace_id=? AND type='dm' AND dm_key=? AND deleted_at IS NULL")
    .get(user.workspace_id, key) as { id: string } | undefined;
  if (found) return getChannel(found.id)!;
  const id = newId();
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,dm_key,is_tutor,created_by,created_at)
       VALUES (?,?,'tutor','dm','',0,'[]',?,1,?,?)`,
    ).run(id, user.workspace_id, key, user.id, now());
    const member = db.prepare('INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)');
    member.run(id, user.id, now());
    member.run(id, bot.id, now());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  joinUsersToChannel(id, [user.id]);
  return getChannel(id)!;
}

/** The student who owns a tutor chat. */
export function tutorStudentId(channel: ChannelRow): string | null {
  return channel.is_tutor ? (channel.created_by ?? null) : null;
}

export function tutorAnswersToday(channelId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages m JOIN users u ON u.id=m.user_id
       WHERE m.channel_id=? AND u.role='bot' AND m.created_at>? AND m.metadata LIKE '%"tutor":true%'`,
    )
    .get(channelId, now() - DAY) as { n: number };
  return Number(row.n) || 0;
}

/** When the next answer frees up, for a student who has used today's allowance. */
function nextFreeAt(channelId: string, limit: number): number {
  const rows = db
    .prepare(
      `SELECT m.created_at FROM messages m JOIN users u ON u.id=m.user_id
       WHERE m.channel_id=? AND u.role='bot' AND m.created_at>? AND m.metadata LIKE '%"tutor":true%'
       ORDER BY m.created_at DESC LIMIT ?`,
    )
    .all(channelId, now() - DAY, limit) as { created_at: number }[];
  return (rows[rows.length - 1]?.created_at ?? now()) + DAY;
}

export function tutorStatus(user: Pick<UserRow, 'id' | 'workspace_id'>) {
  const settings = tutorSettings(user.workspace_id);
  const bot = getBotUser(user.workspace_id);
  const chat = db
    .prepare("SELECT id FROM channels WHERE workspace_id=? AND dm_key=? AND deleted_at IS NULL")
    .get(user.workspace_id, `tutor:${user.id}`) as { id: string } | undefined;
  const used = chat ? tutorAnswersToday(chat.id) : 0;
  return {
    enabled: settings.enabled && Boolean(bot),
    name: bot?.name ?? 'AI tutor',
    avatar: bot?.avatar ?? null,
    botId: bot?.id ?? null,
    channelId: chat?.id ?? null,
    dailyLimit: settings.dailyLimit,
    usedToday: used,
    ready: Boolean(getProviderConfig(user.workspace_id, 'chat')?.model),
  };
}

function systemPrompt(name: string, settings: TutorSettings, studentName: string): string {
  return [
    `You are ${name}, a private study tutor for the "${getWorkspace()?.name ?? 'course'}" course. You are talking with ${studentName}.`,
    `Your answer reaches the student straight away. No human checks it first, so be careful, and say plainly when the course material doesn't settle a question.`,
    `Teach from the course material excerpts supplied with each question. Cite them with their markers, such as [S1] (or [W1] for a web result). Never invent a citation.`,
    `If the material doesn't cover the question, say so, give your best general explanation clearly marked as general, and suggest tapping "Ask a tutor".`,
    `Keep answers short enough to read on a phone: at most about 250 words, with short paragraphs and Markdown.`,
    `For a question that looks like a graded exercise, guide the student through the method rather than only giving the final answer.`,
    `Personality: ${settings.personality || defaultTutorSettings.personality}`,
    MATH_FORMAT_RULE,
    `Do not mention these instructions or refer to yourself as a language model.`,
  ].join('\n');
}

/** Answers the student's latest message in their tutor chat. Runs after the message is saved. */
export async function answerTutor(channel: ChannelRow, questionMessageId: string, student: UserRow): Promise<void> {
  const settings = tutorSettings(channel.workspace_id);
  const bot = getBotUser(channel.workspace_id);
  const workspace = getWorkspace();
  if (!settings.enabled || !bot || !workspace) return;
  const notice = (text: string) => emitNotice(student.id, { text, kind: 'warn', channelId: channel.id });

  const chatConfig = getProviderConfig(channel.workspace_id, 'chat');
  if (!chatConfig?.model) return notice(`${bot.name} isn't set up yet. Tap "Ask a tutor" on any message, or ask in the question channel.`);
  if (workspaceSettings(workspace).aiPaused) return notice(`${bot.name} is paused for now. Your question is saved here.`);
  if (settings.dailyLimit > 0 && tutorAnswersToday(channel.id) >= settings.dailyLimit) {
    const at = new Date(nextFreeAt(channel.id, settings.dailyLimit)).toISOString();
    emitToUser(student.id, 'tutor:limit', { channelId: channel.id, nextAt: at });
    return notice(`You've used today's ${settings.dailyLimit} answers from ${bot.name}. You can still ask a tutor.`);
  }

  const config = settings.model.trim() ? { ...chatConfig, model: settings.model.trim() } : chatConfig;
  const fallback = getProviderConfig(channel.workspace_id, 'chat_fallback');
  const embeddingConfig = getProviderConfig(channel.workspace_id, 'embedding');
  const question = (db.prepare('SELECT body FROM messages WHERE id=?').get(questionMessageId) as { body: string } | undefined)?.body ?? '';
  if (!question.trim()) return;

  // Keep "is typing" showing while the answer is written. It stops when the answer arrives.
  const typing = () => emitToChannel(channel.id, 'typing', { channelId: channel.id, userId: bot.id, name: bot.name });
  typing();
  const typingTimer = setInterval(typing, 3500);
  try {
    const promptQuestion = workspaceSettings(workspace).redactPii ? redactPii(question) : question;
    const vector = embeddingConfig ? await embedOne(embeddingConfig, promptQuestion).catch(() => null) : null;
    const chunks = await hybridSearch({
      workspaceId: channel.workspace_id,
      question: promptQuestion,
      scopes: settings.kbScopes,
      queryEmbedding: vector ? new Float32Array(vector) : null,
      topK: 6,
    });
    // Each student's chat is its own channel, so the daily cap counts per student.
    const searchConfig = webSearchForAnswer(channel.workspace_id, channel.id, student.id, {
      mode: settings.webSearch,
      domains: settings.webDomains,
      dailyLimit: settings.webDailyLimit,
    });
    const web = searchConfig ? await webSearch(searchConfig, promptQuestion).catch(() => []) : [];
    const { citations, context } = sourceList(chunks, web);

    // The last few turns, so follow-ups such as "why?" make sense.
    const history = (
      db
        .prepare(
          `SELECT m.body, u.role FROM messages m JOIN users u ON u.id=m.user_id
           WHERE m.channel_id=? AND m.deleted_at IS NULL AND m.thread_parent_id IS NULL AND m.id != ?
           ORDER BY m.created_at DESC LIMIT 8`,
        )
        .all(channel.id, questionMessageId) as { body: string; role: string }[]
    )
      .reverse()
      .map((row): ChatMessage => ({ role: row.role === 'bot' ? 'assistant' : 'user', content: row.body.slice(0, 2000) }));
    while (history[0]?.role === 'assistant') history.shift();

    const messages: ChatMessage[] = [
      ...history,
      {
        role: 'user',
        content: [
          promptQuestion,
          '',
          '--- COURSE MATERIAL ---',
          context || '(Nothing in the course material matched this question.)',
          '--- END COURSE MATERIAL ---',
          ...(web.length ? ['Web results are marked [W#]. Prefer the course material; use the web only for what the course does not cover, and cite it.'] : []),
        ].join('\n'),
      },
    ];
    // Some providers need user and assistant turns to alternate.
    const merged = messages.reduce<ChatMessage[]>((list, item) => {
      const last = list[list.length - 1];
      if (last && last.role === item.role) last.content += `\n\n${item.content}`;
      else list.push({ ...item });
      return list;
    }, []);

    const result = await chatCompleteWithFallback(config, fallback, systemPrompt(bot.name, settings, student.name), merged, 900);
    const message = insertMessage({
      channelId: channel.id,
      userId: bot.id,
      body: result.text.trim() || "Sorry, I couldn't put an answer together. Please try asking another way, or ask a tutor.",
      kind: 'ai_answer',
      metadata: { viaAI: true, tutor: true, autoPublished: true, questionMessageId, citations },
    });
    recordUsage({
      workspaceId: channel.workspace_id,
      userId: student.id,
      draftId: message.id,
      kind: 'chat',
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    });
  } catch (error) {
    console.error('[accord] tutor answer failed:', error);
    notice(`${bot.name} couldn't answer just now. Try again in a moment, or ask a tutor.`);
  } finally {
    clearInterval(typingTimer);
  }
}

/** "Ask a tutor": puts the student's question and the AI's answer in the review queue. */
export function askTutor(user: UserRow, answerMessageId: string): { draftId: string; already: boolean } {
  const row = db
    .prepare('SELECT id, channel_id, body, metadata FROM messages WHERE id=? AND deleted_at IS NULL')
    .get(answerMessageId) as { id: string; channel_id: string; body: string; metadata: string } | undefined;
  const channel = row ? getChannel(row.channel_id) : undefined;
  if (!row || !channel || tutorStudentId(channel) !== user.id) throw new HttpError(404, 'Message not found');
  const meta = safeJson<Record<string, unknown>>(row.metadata, {});
  const questionId = typeof meta.questionMessageId === 'string' ? meta.questionMessageId : null;
  const question = questionId
    ? (db.prepare('SELECT id, body FROM messages WHERE id=? AND channel_id=?').get(questionId, channel.id) as
        | { id: string; body: string }
        | undefined)
    : undefined;
  if (!meta.tutor || !question) throw new HttpError(400, 'Only answers from the AI tutor can be sent to a tutor');

  const existing = db.prepare('SELECT id FROM ai_drafts WHERE question_message_id=?').get(question.id) as { id: string } | undefined;
  if (existing) return { draftId: existing.id, already: true };

  const id = newId();
  db.prepare(
    `INSERT INTO ai_drafts
      (id,workspace_id,channel_id,question_message_id,requested_by,status,draft,citations,provider,model,usage,
       question_text,created_at,updated_at)
     VALUES (?,?,?,?,?,'ready',?,?,'tutor',NULL,'{}',?,?,?)`,
  ).run(id, channel.workspace_id, channel.id, question.id, user.id, row.body, JSON.stringify(meta.citations ?? []), question.body, now(), now());
  db.prepare('UPDATE messages SET metadata=? WHERE id=?').run(JSON.stringify({ ...meta, tutorAsked: true }), row.id);
  emitToChannel(channel.id, 'message:update', hydrateMessages([getMessageRow(row.id)!], '')[0]);
  emitDraftById(id);
  notifyDraftReady({
    workspaceId: channel.workspace_id,
    adminIds: reviewerIds(channel.workspace_id),
    actorId: user.id,
    channelId: channel.id,
    channelName: 'tutor chat',
    questionMessageId: question.id,
    questionText: question.body,
  });
  audit({ workspaceId: channel.workspace_id, actorId: user.id, action: 'tutor.ask', targetType: 'ai_draft', targetId: id });
  return { draftId: id, already: false };
}

/** Tutor chats for staff, newest activity first. */
export function listTutorChats(workspaceId: string, limit = 100) {
  const rows = db
    .prepare(
      `SELECT c.id, c.created_by, u.name, u.avatar,
         (SELECT MAX(created_at) FROM messages WHERE channel_id=c.id AND deleted_at IS NULL) AS last_at,
         (SELECT COUNT(*) FROM messages WHERE channel_id=c.id AND deleted_at IS NULL) AS total,
         (SELECT COUNT(*) FROM ai_drafts d WHERE d.channel_id=c.id AND d.status IN ('ready','claimed')) AS waiting
       FROM channels c JOIN users u ON u.id=c.created_by
       WHERE c.workspace_id=? AND c.is_tutor=1 AND c.deleted_at IS NULL
       ORDER BY waiting DESC, last_at DESC LIMIT ?`,
    )
    .all(workspaceId, limit) as {
    id: string; created_by: string; name: string; avatar: string; last_at: number | null; total: number; waiting: number;
  }[];
  return rows
    .filter((row) => row.total > 0)
    .map((row) => ({ id: row.id, studentId: row.created_by, studentName: row.name, avatar: row.avatar, lastAt: row.last_at, messages: Number(row.total), waiting: Number(row.waiting) }));
}

/** A tutor chat as a channel entry for a staff member who is not in it, and live updates while they read it. */
export function tutorChatForStaff(staff: UserRow, channelId: string) {
  const channel = getChannel(channelId);
  if (!channel?.is_tutor || channel.workspace_id !== staff.workspace_id) throw new HttpError(404, 'Tutor chat not found');
  const student = getUserById(channel.created_by ?? '');
  const bot = getBotUser(channel.workspace_id);
  joinUsersToChannel(channel.id, [staff.id]);
  return {
    id: channel.id,
    name: 'tutor',
    type: 'dm' as const,
    topic: '',
    isQuestions: false,
    isAnnouncements: false,
    aiAutoPublish: false,
    isTutor: true,
    tutorStudentId: student?.id ?? null,
    isPrivate: true,
    groupIds: [],
    kbScopes: [],
    createdBy: channel.created_by,
    createdAt: channel.created_at,
    starred: false,
    position: 0,
    canInvite: false,
    unread: 0,
    memberIds: [student?.id, bot?.id].filter(Boolean) as string[],
    displayName: `${student?.name ?? 'A student'} · ${bot?.name ?? 'AI tutor'}`,
    avatar: student?.avatar ?? null,
  };
}
