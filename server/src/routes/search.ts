import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { z } from 'zod';
import { db, getChannel } from '../db.js';
import { asyncHandler, parse } from '../http.js';
import { rankSimilar } from '../similar.js';
import type { Citation } from '../ai/draft.js';
import { HttpError, safeJson, snippet } from '../util.js';
import { accessibleChannelIds, canAccessChannel } from '../access.js';

export const searchRouter = Router();
searchRouter.use(requireAuth);

function citationsFromMetadata(metadata: string | null): Citation[] {
  const parsed = safeJson<Record<string, unknown>>(metadata, {});
  return Array.isArray(parsed.citations) ? (parsed.citations as Citation[]) : [];
}

function makeSnippet(body: string, query: string): string {
  const clean = body.replace(/\s+/g, ' ').trim();
  const index = clean.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return snippet(clean, 180);
  const start = Math.max(0, index - 70);
  return `${start > 0 ? '…' : ''}${clean.slice(start, index + query.length + 100)}${index + query.length + 100 < clean.length ? '…' : ''}`;
}

searchRouter.get(
  '/search',
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const query = String(req.query.q ?? '').trim().slice(0, 200);
    if (query.length < 2) {
      res.json({ messages: [], answers: [] });
      return;
    }
    const channelIds = accessibleChannelIds(user.workspaceId, user.id);
    if (!channelIds.length) {
      res.json({ messages: [], answers: [] });
      return;
    }
    const placeholders = channelIds.map(() => '?').join(',');
    const like = `%${query.toLowerCase()}%`;

    const messageRows = db
      .prepare(
        `SELECT m.id, m.channel_id, m.thread_parent_id, m.body, m.created_at, m.kind, m.anonymous,
                c.name AS channel_name, c.type AS channel_type,
                u.name AS author_name, u.avatar AS author_avatar
         FROM messages m
         JOIN channels c ON c.id = m.channel_id
         JOIN users u ON u.id = m.user_id
         WHERE m.channel_id IN (${placeholders}) AND m.deleted_at IS NULL
           AND lower(m.body) LIKE ?
         ORDER BY m.created_at DESC LIMIT 50`,
      )
      .all(...channelIds, like) as unknown as {
      id: string;
      channel_id: string;
      thread_parent_id: string | null;
      body: string;
      created_at: number;
      kind: string;
      anonymous: number;
      channel_name: string;
      channel_type: string;
      author_name: string;
      author_avatar: string;
    }[];

    const answerRows = db
      .prepare(
        `SELECT aa.*, c.name AS channel_name, u.name AS approved_by_name,
                am.metadata AS answer_metadata
         FROM approved_answers aa
         JOIN channels c ON c.id = aa.channel_id
         LEFT JOIN users u ON u.id = aa.approved_by
         LEFT JOIN messages am ON am.id = aa.answer_message_id
         WHERE aa.workspace_id=? AND aa.channel_id IN (${placeholders})
           AND (lower(aa.question_text) LIKE ? OR lower(aa.answer_text) LIKE ?)
           AND (am.id IS NULL OR am.deleted_at IS NULL)
         ORDER BY aa.approved_at DESC LIMIT 20`,
      )
      .all(user.workspaceId, ...channelIds, like, like) as unknown as {
      id: string;
      channel_id: string;
      channel_name: string;
      question_text: string;
      answer_text: string;
      question_message_id: string;
      answer_message_id: string | null;
      approved_by: string;
      approved_by_name: string | null;
      approved_at: number;
      tags: string;
      answer_metadata: string | null;
    }[];

    const messages = messageRows.map((row) => ({
      id: row.id,
      channelId: row.channel_id,
      channelName: row.channel_name,
      channelType: row.channel_type,
      threadId: row.thread_parent_id,
      body: row.body,
      snippet: makeSnippet(row.body, query),
      createdAt: row.created_at,
      kind: row.kind,
      authorName: row.anonymous ? 'Anonymous' : row.author_name,
      authorAvatar: row.anonymous ? '#6b7280,#374151' : row.author_avatar,
      jumpMessageId: row.thread_parent_id || row.id,
    }));

    const answers = answerRows.map((row) => ({
      id: row.id,
      channelId: row.channel_id,
      channelName: row.channel_name,
      question: row.question_text,
      answer: snippet(row.answer_text, 300),
      questionMessageId: row.question_message_id,
      answerMessageId: row.answer_message_id,
      approvedBy: row.approved_by_name,
      approvedAt: row.approved_at,
      tags: safeJson<string[]>(row.tags, []),
      citations: citationsFromMetadata(row.answer_metadata),
    }));

    res.json({ messages, answers });
  }),
);

const similarSchema = z.object({ text: z.string().max(1000) });

// A POST, so what someone is still typing does not end up in server logs.
searchRouter.post(
  '/channels/:id/similar',
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const channel = getChannel(String(req.params.id));
    if (!channel || channel.workspace_id !== user.workspaceId || !canAccessChannel(channel, user.id)) {
      throw new HttpError(404, 'Channel not found');
    }
    const { text } = parse(similarSchema, req.body);
    if (!channel.is_questions) {
      res.json({ answers: [] });
      return;
    }
    const channelIds = accessibleChannelIds(user.workspaceId, user.id);
    const rows = db
      .prepare(
        `SELECT aa.id, aa.question_text AS question, aa.tags FROM approved_answers aa
         LEFT JOIN messages am ON am.id = aa.answer_message_id
         WHERE aa.workspace_id=? AND aa.channel_id IN (${channelIds.map(() => '?').join(',')})
           AND (am.id IS NULL OR am.deleted_at IS NULL)
         ORDER BY aa.approved_at DESC LIMIT 2000`,
      )
      .all(user.workspaceId, ...channelIds) as { id: string; question: string; tags: string }[];
    // As for AI drafts, one cohort's answers are not offered to another.
    const scopes = safeJson<string[]>(channel.kb_scopes, []);
    const usable = rows.filter(
      (row) => !scopes.length || safeJson<string[]>(row.tags, []).some((tag) => scopes.includes(tag)),
    );
    const load = db.prepare(
      'SELECT id, channel_id, question_message_id, question_text, answer_text, approved_at FROM approved_answers WHERE id=?',
    );
    const answers = rankSimilar(text, usable).map(({ id }) => {
      const row = load.get(id) as {
        id: string;
        channel_id: string;
        question_message_id: string;
        question_text: string;
        answer_text: string;
        approved_at: number;
      };
      return {
        id: row.id,
        channelId: row.channel_id,
        questionMessageId: row.question_message_id,
        question: row.question_text,
        answer: row.answer_text,
        approvedAt: row.approved_at,
      };
    });
    res.json({ answers });
  }),
);

searchRouter.get(
  '/answers',
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const query = String(req.query.q ?? '').trim().slice(0, 200);
    const tag = String(req.query.tag ?? '').trim().slice(0, 60);
    const channelIds = accessibleChannelIds(user.workspaceId, user.id);
    if (!channelIds.length) {
      res.json({ answers: [], tags: [] });
      return;
    }
    const placeholders = channelIds.map(() => '?').join(',');
    const params: (string | number)[] = [user.workspaceId, ...channelIds];
    let where = `aa.workspace_id=? AND aa.channel_id IN (${placeholders}) AND (am.id IS NULL OR am.deleted_at IS NULL)`;
    if (query) {
      where += ' AND (lower(aa.question_text) LIKE ? OR lower(aa.answer_text) LIKE ?)';
      params.push(`%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`);
    }
    if (tag) {
      where += ' AND EXISTS (SELECT 1 FROM json_each(aa.tags) WHERE value=?)';
      params.push(tag);
    }

    const rows = db
      .prepare(
        `SELECT aa.*, c.name AS channel_name, u.name AS approved_by_name,
                am.metadata AS answer_metadata
         FROM approved_answers aa
         JOIN channels c ON c.id = aa.channel_id
         LEFT JOIN users u ON u.id = aa.approved_by
         LEFT JOIN messages am ON am.id = aa.answer_message_id
         WHERE ${where}
         ORDER BY aa.approved_at DESC LIMIT 100`,
      )
      .all(...params) as unknown as {
      id: string;
      channel_id: string;
      channel_name: string;
      question_text: string;
      answer_text: string;
      question_message_id: string;
      answer_message_id: string | null;
      approved_by_name: string | null;
      approved_at: number;
      tags: string;
      answer_metadata: string | null;
    }[];

    const feedbackRows = db
      .prepare(
        `SELECT message_id, SUM(CASE WHEN helpful=1 THEN 1 ELSE 0 END) AS helpful,
                SUM(CASE WHEN helpful=0 THEN 1 ELSE 0 END) AS not_helpful
         FROM answer_feedback WHERE workspace_id=? GROUP BY message_id`,
      )
      .all(user.workspaceId) as unknown as {
      message_id: string;
      helpful: number;
      not_helpful: number;
    }[];
    const feedbackByMessage = new Map(
      feedbackRows.map((row) => [
        row.message_id,
        { helpful: Number(row.helpful) || 0, notHelpful: Number(row.not_helpful) || 0 },
      ]),
    );

    const tagSet = new Set<string>();
    for (const row of rows) for (const value of safeJson<string[]>(row.tags, [])) tagSet.add(value);

    res.json({
      answers: rows.map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        channelName: row.channel_name,
        question: row.question_text,
        answer: row.answer_text,
        questionMessageId: row.question_message_id,
        answerMessageId: row.answer_message_id,
        approvedBy: row.approved_by_name,
        approvedAt: row.approved_at,
        tags: safeJson<string[]>(row.tags, []),
        citations: citationsFromMetadata(row.answer_metadata),
        feedback: row.answer_message_id ? feedbackByMessage.get(row.answer_message_id) ?? null : null,
      })),
      tags: [...tagSet].sort(),
    });
  }),
);
