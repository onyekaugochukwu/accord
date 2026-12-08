import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireReviewer, type AuthedRequest } from '../auth.js';
import { db, getChannel, getWorkspace } from '../db.js';
import { asyncHandler, param, parse } from '../http.js';
import { canAccessChannel } from '../access.js';
import {
  approveDraft,
  claimDraft,
  getDraft,
  listDrafts,
  rejectDraft,
  releaseDraft,
  serializeDraft,
} from '../ai/draft.js';

export const reviewRouter = Router();
reviewRouter.use(requireAuth, requireReviewer);

function draftForUser(id: string, userId: string) {
  const workspace = getWorkspace();
  const draft = getDraft(id);
  if (!workspace || !draft || draft.workspace_id !== workspace.id) return null;
  const channel = getChannel(draft.channel_id);
  if (!channel || !canAccessChannel(channel, userId)) return null;
  return draft;
}

reviewRouter.get('/drafts', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const workspace = getWorkspace()!;
  const mode = req.query.status === 'failed' ? 'failed' : 'active';
  const drafts = listDrafts(workspace.id, mode).filter((draft) => {
    const channel = getChannel(draft.channelId);
    return channel ? canAccessChannel(channel, user.id) : false;
  });
  res.json({ drafts });
});

reviewRouter.get('/drafts/:id', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const draft = draftForUser(param(req, 'id'), user.id);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  res.json({ draft: serializeDraft(draft) });
});

reviewRouter.post('/drafts/:id/claim', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const draft = draftForUser(param(req, 'id'), user.id);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  res.json({ draft: serializeDraft(claimDraft(draft.id, user.id)) });
});

reviewRouter.post('/drafts/:id/release', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const draft = draftForUser(param(req, 'id'), user.id);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  res.json({ draft: serializeDraft(releaseDraft(draft.id, user.id)) });
});

const approveSchema = z.object({
  text: z.string().min(1).max(20_000),
  addToKb: z.boolean().optional().default(false),
});

reviewRouter.post('/drafts/:id/approve', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const draft = draftForUser(param(req, 'id'), user.id);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  const input = parse(approveSchema, req.body);
  const result = approveDraft({
    draftId: draft.id,
    adminId: user.id,
    adminName: user.name,
    finalText: input.text,
    addToKb: input.addToKb,
  });
  res.json({
    messageId: result.messageId,
    draft: serializeDraft(result.draft),
    kbWarning: result.kbWarning,
  });
});

const rejectSchema = z.object({
  answer: z.string().max(20_000).optional(),
  addToKb: z.boolean().optional().default(false),
});

reviewRouter.post('/drafts/:id/reject', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const draft = draftForUser(param(req, 'id'), user.id);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  const input = parse(rejectSchema, req.body ?? {});
  const result = rejectDraft({
    draftId: draft.id,
    adminId: user.id,
    adminName: user.name,
    answer: input.answer,
    addToKb: input.addToKb,
  });
  res.json({ messageId: result.messageId, draft: serializeDraft(result.draft) });
});

reviewRouter.get('/questions', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const workspace = getWorkspace()!;
  const status = String(req.query.status ?? 'open');
  const allowed = ['open', 'answered', 'resolved', 'all'];
  const filter = allowed.includes(status) ? status : 'open';
  const condition = filter === 'all' ? 'm.question_state IS NOT NULL' : 'm.question_state=?';
  const params = filter === 'all' ? [workspace.id] : [workspace.id, filter];
  const rows = db
    .prepare(
      `SELECT m.id, m.channel_id, m.user_id, m.body, m.created_at, m.question_state, m.anonymous,
              c.name AS channel_name, u.name AS author_name, u.avatar AS author_avatar,
              (SELECT COUNT(*) FROM messages r WHERE r.thread_parent_id=m.id AND r.deleted_at IS NULL) AS reply_count,
              (SELECT status FROM ai_drafts d WHERE d.question_message_id=m.id ORDER BY d.created_at DESC LIMIT 1) AS draft_status
       FROM messages m
       JOIN channels c ON c.id = m.channel_id
       JOIN users u ON u.id = m.user_id
       WHERE c.workspace_id=? AND m.deleted_at IS NULL AND ${condition}
       ORDER BY m.created_at ASC LIMIT 300`,
    )
    .all(...params) as unknown as {
    id: string;
    channel_id: string;
    user_id: string;
    body: string;
    created_at: number;
    question_state: string;
    anonymous: number;
    channel_name: string;
    author_name: string;
    author_avatar: string;
    reply_count: number;
    draft_status: string | null;
  }[];
  res.json({
    questions: rows
      .filter((row) => {
        const channel = getChannel(row.channel_id);
        return channel ? canAccessChannel(channel, user.id) : false;
      })
      .map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        channelName: row.channel_name,
        author: row.anonymous
          ? { id: 'anonymous', name: 'Anonymous', avatar: '#6b7280,#374151' }
          : { id: row.user_id, name: row.author_name, avatar: row.author_avatar },
        body: row.body,
        createdAt: row.created_at,
        questionState: row.question_state,
        replyCount: Number(row.reply_count) || 0,
        draftStatus: row.draft_status,
      })),
  });
});
