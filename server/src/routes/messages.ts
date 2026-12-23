import { Router } from 'express';
import { z } from 'zod';
import type { AuthedRequest } from '../auth.js';
import { requireAuth } from '../auth.js';
import { db, getWorkspace, workspaceSettings } from '../db.js';
import { getUserById } from '../db.js';
import { asyncHandler, channelFor, param, parse } from '../http.js';
import { emitToChannel, onlineUserIds } from '../realtime.js';
import {
  getMessageRow,
  hydrateMessages,
  insertMessage,
  type MessageRow,
} from '../services/messages.js';
import {
  broadcastMentionScope,
  resolveAdminMentions,
  resolveMentionedUsers,
} from '../services/mentions.js';
import { audit } from '../audit.js';
import {
  canAccessChannel,
  canUseBroadcastMentions,
  channelMemberIds,
  reviewersForChannel,
} from '../access.js';
import { claimableFile, sweepStoredFiles } from '../files.js';
import {
  notifyAnnouncement,
  notifyBroadcast,
  notifyMentions,
  notifyNewQuestion,
  notifyThreadParticipants,
  notifyNegativeFeedback,
} from '../notifications.js';
import { maybeAutoPause, maybeTriggerDraft, serializeDraft, type DraftRow } from '../ai/draft.js';
import { answerTutor, tutorStudentId } from '../ai/tutor.js';
import { chatCompleteWithFallback, getProviderConfig, type ChatMessage } from '../ai/providers.js';
import { recordUsage } from '../limits.js';
import { coursePassages } from '../passages.js';
import { HttpError, newId, now } from '../util.js';

export const messageRouter = Router();

messageRouter.get(
  '/channels/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    const limitRaw = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 50;
    const beforeRaw = Number(req.query.before);
    const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? beforeRaw : now() + 1;

    const rows = db
      .prepare(
        `SELECT * FROM messages WHERE channel_id=? AND thread_parent_id IS NULL
           AND deleted_at IS NULL AND created_at < ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(channel.id, before, limit) as unknown as MessageRow[];

    const messages = hydrateMessages(rows.reverse(), req2.user!.id);
    res.json({ messages, hasMore: rows.length === limit });
  }),
);

messageRouter.get(
  '/channels/:id/thread/:messageId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    const parent = getMessageRow(param(req, 'messageId'));
    if (!parent || parent.channel_id !== channel.id) throw new HttpError(404, 'Message not found');
    if (parent.thread_parent_id) throw new HttpError(400, 'Open the parent message to view the thread');

    const replies = db
      .prepare(
        `SELECT * FROM messages WHERE thread_parent_id=? AND deleted_at IS NULL
         ORDER BY created_at ASC LIMIT 300`,
      )
      .all(parent.id) as unknown as MessageRow[];

    const [parentMessage] = hydrateMessages([parent], req2.user!.id);
    const hydratedReplies = hydrateMessages(replies, req2.user!.id);

    let draft = null;
    if (req2.user!.role === 'admin' || req2.user!.canReview) {
      const row = db
        .prepare(
          'SELECT * FROM ai_drafts WHERE question_message_id=? ORDER BY created_at DESC LIMIT 1',
        )
        .get(parent.id) as DraftRow | undefined;
      if (row) draft = serializeDraft(row);
    }

    res.json({ parent: parentMessage, replies: hydratedReplies, draft });
  }),
);

messageRouter.get(
  '/channels/:id/passages/:messageId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const channel = channelFor(req as AuthedRequest, param(req, 'id'));
    const question = getMessageRow(param(req, 'messageId'));
    if (!question || question.channel_id !== channel.id || question.deleted_at) {
      throw new HttpError(404, 'Message not found');
    }
    const wanted =
      channel.is_questions && question.question_state === 'open' && workspaceSettings(getWorkspace()!).instantPassages;
    res.json({ passages: wanted ? await coursePassages(channel, question.body) : [] });
  }),
);

messageRouter.post(
  '/channels/:id/thread/:messageId/summarize',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    const parent = getMessageRow(param(req, 'messageId'));
    if (!parent || parent.channel_id !== channel.id || parent.thread_parent_id) {
      throw new HttpError(404, 'Thread not found');
    }
    const replies = db
      .prepare(
        `SELECT * FROM messages WHERE thread_parent_id=? AND deleted_at IS NULL
         ORDER BY created_at ASC LIMIT 200`,
      )
      .all(parent.id) as unknown as MessageRow[];
    if (!replies.length) throw new HttpError(400, 'This thread has no replies to summarize');

    const workspace = getWorkspace();
    if (!workspace) throw new HttpError(400, 'Workspace not found');
    const settings = workspaceSettings(workspace);
    if (settings.aiPaused) throw new HttpError(409, 'The AI assistant is paused by an admin');
    const chatConfig = getProviderConfig(workspace.id, 'chat');
    if (!chatConfig || !chatConfig.model) {
      throw new HttpError(400, 'No chat provider is configured');
    }
    const fallbackConfig = getProviderConfig(workspace.id, 'chat_fallback');

    const authorName = (id: string): string => {
      const row = db.prepare('SELECT name FROM users WHERE id=?').get(id) as
        | { name: string }
        | undefined;
      return row?.name ?? 'Member';
    };
    const transcript = [parent, ...replies]
      .map((message) => {
        const who = message.anonymous ? 'Anonymous' : authorName(message.user_id);
        return `${who}: ${message.body.slice(0, 1200)}`;
      })
      .join('\n')
      .slice(0, 14_000);

    const system =
      'You summarize chat threads for a workspace. Return a concise, neutral summary with 3-6 short bullet points. ' +
      'Capture decisions, open questions, action items, and who owns them. Do not invent facts.';
    const messages: ChatMessage[] = [
      {
        role: 'user',
        content: `Summarize this thread in #${channel.name}.\n\n${transcript}`,
      },
    ];

    const result = await chatCompleteWithFallback(chatConfig, fallbackConfig, system, messages, 700);
    recordUsage({
      workspaceId: workspace.id,
      userId: req2.user!.id,
      draftId: `summary-${newId()}`,
      kind: 'chat',
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    });
    maybeAutoPause(workspace.id);
    audit({
      workspaceId: workspace.id,
      actorId: req2.user!.id,
      action: 'thread.summarize',
      targetType: 'message',
      targetId: parent.id,
      detail: { channelId: channel.id, replies: replies.length },
    });
    res.json({
      summary: result.text,
      provider: result.provider,
      model: result.model,
      replies: replies.length,
    });
  }),
);

const attachmentSchema = z.object({
  fileId: z.string('Reload Accord to attach files.').uuid(),
});

const createMessageSchema = z.object({
  body: z.string().max(10_000).default(''),
  threadParentId: z.string().uuid().nullish(),
  anonymous: z.boolean().optional(),
  attachments: z.array(attachmentSchema).max(5).optional(),
});

messageRouter.post(
  '/channels/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    const input = parse(createMessageSchema, req.body);
    const body = input.body.trim();
    if (!body && !input.attachments?.length) throw new HttpError(400, 'Message cannot be empty');
    if (channel.is_announcements && req2.user!.role !== 'admin') {
      throw new HttpError(403, 'Only admins can post in an announcement channel');
    }
    const files = [...new Set((input.attachments ?? []).map((attachment) => attachment.fileId))].map((fileId) =>
      claimableFile(fileId, {
        workspaceId: req2.user!.workspaceId,
        uploaderId: req2.user!.id,
        purpose: 'attachment',
        channelId: channel.id,
      }),
    );

    if (input.threadParentId) {
      const parent = getMessageRow(input.threadParentId);
      if (!parent || parent.channel_id !== channel.id || parent.thread_parent_id) {
        throw new HttpError(404, 'Thread not found in this channel');
      }
    }

    const broadcastScope = body ? broadcastMentionScope(body) : null;
    if (broadcastScope) {
      const workspace = getWorkspace();
      if (!workspace) throw new HttpError(400, 'Workspace not found');
      const settings = workspaceSettings(workspace);
      if (!canUseBroadcastMentions(req2.user!, settings)) {
        throw new HttpError(
          403,
          'Only admins can use @channel, @here, @all, or @everyone unless workspace settings allow it.',
        );
      }
    }

    const anonymous = Boolean(input.anonymous && channel.is_questions && !input.threadParentId);
    const message = insertMessage({
      channelId: channel.id,
      userId: req2.user!.id,
      body,
      threadParentId: input.threadParentId ?? null,
      kind: 'user',
      anonymous,
      files,
    });

    if (body) {
      const mentioned = resolveMentionedUsers(body, req2.user!.workspaceId).filter((userId) =>
        canAccessChannel(channel, userId),
      );
      notifyMentions({
        workspaceId: req2.user!.workspaceId,
        userIds: mentioned,
        actorId: anonymous ? null : req2.user!.id,
        actorName: anonymous ? 'Anonymous' : req2.user!.name,
        channelId: channel.id,
        messageId: message.id,
        body,
      });

      if (broadcastScope) {
        const online = new Set(onlineUserIds());
        const recipients = channelMemberIds(channel).filter(
          (userId) => broadcastScope !== 'here' || online.has(userId),
        );
        notifyBroadcast({
          workspaceId: req2.user!.workspaceId,
          userIds: recipients.filter((userId) => !mentioned.includes(userId)),
          actorId: anonymous ? null : req2.user!.id,
          actorName: anonymous ? 'Anonymous' : req2.user!.name,
          channelId: channel.id,
          channelName: channel.name,
          messageId: message.id,
          body,
          scope: broadcastScope,
        });
      }

      if (input.threadParentId && !broadcastScope) {
        const parent = getMessageRow(input.threadParentId);
        if (parent) {
          const participants = new Set<string>([parent.user_id]);
          const replies = db
            .prepare('SELECT DISTINCT user_id FROM messages WHERE thread_parent_id=?')
            .all(parent.id) as { user_id: string }[];
          for (const reply of replies) participants.add(reply.user_id);
          notifyThreadParticipants({
            workspaceId: req2.user!.workspaceId,
            userIds: [...participants],
            actorId: req2.user!.id,
            actorName: req2.user!.name,
            channelId: channel.id,
            channelName: channel.name,
            parentId: parent.id,
            replyId: message.id,
            body,
          });
        }
      }

      if (channel.is_announcements && !broadcastScope) {
        notifyAnnouncement({
          workspaceId: req2.user!.workspaceId,
          userIds: channelMemberIds(channel),
          actorId: req2.user!.id,
          channelId: channel.id,
          channelName: channel.name,
          messageId: message.id,
          body,
        });
      }

      if (channel.is_questions && !input.threadParentId) {
        notifyNewQuestion({
          workspaceId: req2.user!.workspaceId,
          adminIds: reviewersForChannel(req2.user!.workspaceId, channel),
          actorId: anonymous ? null : req2.user!.id,
          actorName: anonymous ? 'Anonymous' : req2.user!.name,
          channelId: channel.id,
          channelName: channel.name,
          messageId: message.id,
          body,
        });
      }
    }

    // A student writing in their own tutor chat gets an answer straight away. Staff replies never trigger it.
    if (body && !input.threadParentId && channel.is_tutor && tutorStudentId(channel) === req2.user!.id) {
      const student = getUserById(req2.user!.id);
      if (student) void answerTutor(channel, message.id, student);
    }

    if (body && !input.threadParentId && channel.is_questions) {
      const adminIds = resolveAdminMentions(body, req2.user!.workspaceId);
      const workspace = getWorkspace();
      if (workspace) {
        const settings = workspaceSettings(workspace);
        // Staff posting in a question channel are usually informing, not asking.
        if (adminIds.length || (settings.draftWithoutTag && !req2.user!.canReview)) {
          maybeTriggerDraft({
            workspace,
            settings,
            channel,
            messageId: message.id,
            authorId: req2.user!.id,
            body,
            mentionedAdminIds: adminIds,
          });
        }
      }
    }

    res.status(201).json({ message });
  }),
);

const editMessageSchema = z.object({
  body: z.string().min(1).max(10_000),
});

messageRouter.patch(
  '/messages/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    const canEdit =
      row.user_id === req2.user!.id ||
      (req2.user!.role === 'admin' && row.kind === 'ai_answer');
    if (!canEdit) {
      throw new HttpError(403, 'You can only edit your own messages or an admin-approved AI response');
    }
    const input = parse(editMessageSchema, req.body);
    const body = input.body.trim();

    db.prepare('UPDATE messages SET body=?, edited_at=? WHERE id=?').run(body, now(), row.id);
    if (row.kind === 'ai_answer') {
      db.prepare('UPDATE approved_answers SET answer_text=? WHERE answer_message_id=?').run(body, row.id);
    }
    const updated = getMessageRow(row.id)!;
    const [message] = hydrateMessages([updated], '');
    emitToChannel(channel.id, 'message:update', message);
    res.json({ message: hydrateMessages([updated], req2.user!.id)[0] });
  }),
);

messageRouter.delete(
  '/messages/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    if (row.user_id !== req2.user!.id && req2.user!.role !== 'admin') {
      throw new HttpError(403, 'You cannot delete this message');
    }
    db.prepare("UPDATE messages SET body='', deleted_at=? WHERE id=?").run(now(), row.id);
    sweepStoredFiles();
    if (row.kind === 'ai_answer') {
      db.prepare('DELETE FROM approved_answers WHERE answer_message_id=?').run(row.id);
    }
    if (row.thread_parent_id) {
      const replies = db
        .prepare(
          'SELECT COUNT(*) AS total FROM messages WHERE thread_parent_id=? AND deleted_at IS NULL',
        )
        .get(row.thread_parent_id) as { total: number };
      if (Number(replies.total) === 0) {
        const reopened = db
          .prepare(
            `UPDATE messages SET question_state='open'
             WHERE id=? AND question_state='answered' AND deleted_at IS NULL`,
          )
          .run(row.thread_parent_id);
        if (Number(reopened.changes) > 0) {
          emitToChannel(channel.id, 'question:update', {
            messageId: row.thread_parent_id,
            questionState: 'open',
            questionResolvedAt: null,
          });
        }
      }
    }
    audit({
      workspaceId: req2.user!.workspaceId,
      actorId: req2.user!.id,
      action: 'message.delete',
      targetType: 'message',
      targetId: row.id,
      detail: { channelId: channel.id, kind: row.kind },
    });
    emitToChannel(channel.id, 'message:deleted', { messageId: row.id, channelId: channel.id });
    res.json({ ok: true });
  }),
);

messageRouter.post(
  '/messages/:id/ack',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    if (!channel.is_announcements) throw new HttpError(400, 'This is not an announcement channel');
    db.prepare('INSERT OR IGNORE INTO announcement_acks (message_id,user_id,ack_at) VALUES (?,?,?)').run(
      row.id,
      req2.user!.id,
      now(),
    );
    const countRow = db
      .prepare('SELECT COUNT(*) AS total FROM announcement_acks WHERE message_id=?')
      .get(row.id) as { total: number };
    const payload = { messageId: row.id, count: Number(countRow.total) || 0, userId: req2.user!.id };
    emitToChannel(channel.id, 'announcement:ack', payload);
    res.json({ acknowledged: true, count: payload.count });
  }),
);

const feedbackSchema = z.object({
  helpful: z.boolean(),
  comment: z.string().max(1000).optional(),
});

messageRouter.post(
  '/messages/:id/feedback',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    if (row.kind !== 'ai_answer') throw new HttpError(400, 'Only AI answers can receive feedback');
    const channel = channelFor(req2, row.channel_id);
    const input = parse(feedbackSchema, req.body);
    const timestamp = now();
    db.prepare(
      `INSERT INTO answer_feedback (id,workspace_id,message_id,user_id,helpful,comment,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(message_id,user_id) DO UPDATE SET
         helpful=excluded.helpful, comment=excluded.comment, updated_at=excluded.updated_at`,
    ).run(
      newId(),
      req2.user!.workspaceId,
      row.id,
      req2.user!.id,
      input.helpful ? 1 : 0,
      input.comment?.trim() ?? '',
      timestamp,
      timestamp,
    );
    const counts = db
      .prepare(
        `SELECT SUM(CASE WHEN helpful=1 THEN 1 ELSE 0 END) AS helpful,
                SUM(CASE WHEN helpful=0 THEN 1 ELSE 0 END) AS not_helpful
         FROM answer_feedback WHERE message_id=?`,
      )
      .get(row.id) as { helpful: number; not_helpful: number };
    const payload = {
      messageId: row.id,
      helpful: Number(counts.helpful) || 0,
      notHelpful: Number(counts.not_helpful) || 0,
    };
    if (!input.helpful) {
      const admins = db
        .prepare("SELECT id FROM users WHERE workspace_id=? AND role='admin' AND disabled=0")
        .all(req2.user!.workspaceId) as { id: string }[];
      notifyNegativeFeedback({
        workspaceId: req2.user!.workspaceId,
        adminIds: admins.map((admin) => admin.id),
        actorId: req2.user!.id,
        channelId: channel.id,
        channelName: channel.name,
        answerMessageId: row.id,
        threadId: row.thread_parent_id,
        comment: input.comment,
      });
    }
    emitToChannel(channel.id, 'feedback:update', payload);
    res.json({ ...payload, mine: input.helpful });
  }),
);

const resolveSchema = z.object({ resolved: z.boolean() });

messageRouter.post(
  '/messages/:id/resolve',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    if (!row.question_state) throw new HttpError(400, 'This message is not a tracked question');
    const channel = channelFor(req2, row.channel_id);
    if (row.user_id !== req2.user!.id && req2.user!.role !== 'admin' && !req2.user!.canReview) {
      throw new HttpError(403, 'Only the asker or a reviewer can change this question');
    }
    const input = parse(resolveSchema, req.body);
    if (input.resolved) {
      db.prepare(
        "UPDATE messages SET question_state='resolved', question_resolved_at=?, question_resolved_by=? WHERE id=?",
      ).run(now(), req2.user!.id, row.id);
    } else {
      const replies = db
        .prepare('SELECT COUNT(*) AS total FROM messages WHERE thread_parent_id=? AND deleted_at IS NULL')
        .get(row.id) as { total: number };
      db.prepare(
        "UPDATE messages SET question_state=?, question_resolved_at=NULL, question_resolved_by=NULL WHERE id=?",
      ).run(Number(replies.total) > 0 ? 'answered' : 'open', row.id);
    }
    const updated = getMessageRow(row.id)!;
    const payload = {
      messageId: row.id,
      questionState: updated.question_state,
      questionResolvedAt: updated.question_resolved_at,
    };
    audit({
      workspaceId: req2.user!.workspaceId,
      actorId: req2.user!.id,
      action: input.resolved ? 'question.resolve' : 'question.reopen',
      targetType: 'message',
      targetId: row.id,
      detail: { channelId: channel.id },
    });
    emitToChannel(channel.id, 'question:update', payload);
    res.json(payload);
  }),
);

messageRouter.post(
  '/messages/:id/pin',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    if (req2.user!.role !== 'admin' && !req2.user!.canReview) {
      throw new HttpError(403, 'Only reviewers can pin messages');
    }
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    db.prepare(
      `INSERT INTO pinned_messages (message_id,channel_id,workspace_id,pinned_by,pinned_at)
       VALUES (?,?,?,?,?)
       ON CONFLICT(message_id) DO NOTHING`,
    ).run(row.id, channel.id, req2.user!.workspaceId, req2.user!.id, now());
    emitToChannel(channel.id, 'pin:update', { messageId: row.id, pinned: true });
    res.json({ pinned: true });
  }),
);

messageRouter.delete(
  '/messages/:id/pin',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    if (req2.user!.role !== 'admin' && !req2.user!.canReview) {
      throw new HttpError(403, 'Only reviewers can unpin messages');
    }
    const row = getMessageRow(param(req, 'id'));
    if (!row) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    db.prepare('DELETE FROM pinned_messages WHERE message_id=?').run(row.id);
    emitToChannel(channel.id, 'pin:update', { messageId: row.id, pinned: false });
    res.json({ pinned: false });
  }),
);

messageRouter.get(
  '/channels/:id/pins',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    const rows = db
      .prepare(
        `SELECT message_id FROM pinned_messages WHERE channel_id=? ORDER BY pinned_at DESC LIMIT 100`,
      )
      .all(channel.id) as { message_id: string }[];
    const messages = rows
      .map((row) => getMessageRow(row.message_id))
      .filter((row): row is MessageRow => Boolean(row && !row.deleted_at));
    res.json({ messages: hydrateMessages(messages, req2.user!.id) });
  }),
);

const scheduleSchema = z.object({
  body: z.string().min(1).max(10_000),
  scheduledAt: z.number().int().positive(),
});

messageRouter.post(
  '/channels/:id/announcements/schedule',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    if (req2.user!.role !== 'admin') throw new HttpError(403, 'Only admins can schedule announcements');
    const channel = channelFor(req2, param(req, 'id'));
    if (!channel.is_announcements) throw new HttpError(400, 'Not an announcement channel');
    const input = parse(scheduleSchema, req.body);
    const id = newId();
    db.prepare(
      `INSERT INTO scheduled_messages (id,workspace_id,channel_id,user_id,body,scheduled_at,status,created_at)
       VALUES (?,?,?,?,?,?,'pending',?)`,
    ).run(id, req2.user!.workspaceId, channel.id, req2.user!.id, input.body.trim(), input.scheduledAt, now());
    audit({
      workspaceId: req2.user!.workspaceId,
      actorId: req2.user!.id,
      action: 'announcement.schedule',
      targetType: 'channel',
      targetId: channel.id,
      detail: { scheduledAt: input.scheduledAt },
    });
    res.status(201).json({ id, scheduledAt: input.scheduledAt });
  }),
);

messageRouter.get(
  '/channels/:id/announcements/scheduled',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    if (req2.user!.role !== 'admin') throw new HttpError(403, 'Only admins can view scheduled announcements');
    const channel = channelFor(req2, param(req, 'id'));
    const rows = db
      .prepare(
        `SELECT id,body,scheduled_at,status,created_at FROM scheduled_messages
         WHERE channel_id=? AND status='pending' ORDER BY scheduled_at ASC`,
      )
      .all(channel.id) as unknown as {
      id: string;
      body: string;
      scheduled_at: number;
      status: string;
      created_at: number;
    }[];
    res.json({
      scheduled: rows.map((row) => ({
        id: row.id,
        body: row.body,
        scheduledAt: row.scheduled_at,
        status: row.status,
        createdAt: row.created_at,
      })),
    });
  }),
);

messageRouter.delete(
  '/channels/:id/announcements/scheduled/:scheduleId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    if (req2.user!.role !== 'admin') throw new HttpError(403, 'Only admins can cancel announcements');
    const channel = channelFor(req2, param(req, 'id'));
    db.prepare("DELETE FROM scheduled_messages WHERE id=? AND channel_id=? AND status='pending'").run(
      param(req, 'scheduleId'),
      channel.id,
    );
    res.json({ ok: true });
  }),
);

const reactionSchema = z.object({
  emoji: z.string().min(1).max(16),
});

messageRouter.post(
  '/messages/:id/reactions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const row = getMessageRow(param(req, 'id'));
    if (!row || row.deleted_at) throw new HttpError(404, 'Message not found');
    const channel = channelFor(req2, row.channel_id);
    const input = parse(reactionSchema, req.body);
    const emoji = input.emoji;

    const existing = db
      .prepare('SELECT 1 FROM reactions WHERE message_id=? AND user_id=? AND emoji=?')
      .get(row.id, req2.user!.id, emoji);

    if (existing) {
      db.prepare('DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?').run(
        row.id,
        req2.user!.id,
        emoji,
      );
    } else {
      db.prepare(
        'INSERT INTO reactions (message_id,user_id,emoji,created_at) VALUES (?,?,?,?)',
      ).run(row.id, req2.user!.id, emoji, now());
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS total FROM reactions WHERE message_id=? AND emoji=?')
      .get(row.id, emoji) as { total: number };

    emitToChannel(channel.id, 'reaction:update', {
      messageId: row.id,
      channelId: channel.id,
      emoji,
      userId: req2.user!.id,
      active: !existing,
      count: Number(countRow.total) || 0,
    });
    res.json({ active: !existing, count: Number(countRow.total) || 0 });
  }),
);

