import { Router } from 'express';
import { z } from 'zod';
import { cleanDomains } from '../ai/websearch.js';
import { audit } from '../audit.js';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { db, getBotUser } from '../db.js';
import { asyncHandler, param, parse } from '../http.js';
import { emitToWorkspace } from '../realtime.js';
import { listChannelsForUser } from '../services/channels.js';
import { askTutor, listTutorChats, saveTutorSettings, tutorChatFor, tutorChatForStaff, tutorSettings, tutorStatus } from '../ai/tutor.js';
import { HttpError, normalizeTags } from '../util.js';

export const tutorRouter = Router();
const user = (req: unknown) => (req as AuthedRequest).user!;
const staffOnly = (req: unknown) => {
  const me = user(req);
  if (me.role !== 'admin' && !me.canReview) throw new HttpError(403, 'Only staff can see tutor chats');
  return me;
};

tutorRouter.get('/tutor', requireAuth, (req, res) => {
  res.json(tutorStatus({ id: user(req).id, workspace_id: user(req).workspaceId }));
});

/** Opens (or makes) the signed-in person's tutor chat. */
tutorRouter.post('/tutor/open', requireAuth, (req, res) => {
  const me = user(req);
  if (!tutorSettings(me.workspaceId).enabled) throw new HttpError(404, 'The AI tutor is switched off');
  const chat = tutorChatFor({ id: me.id, workspace_id: me.workspaceId });
  res.json({ channel: listChannelsForUser(me.workspaceId, me.id).find((c) => c.id === chat.id), status: tutorStatus({ id: me.id, workspace_id: me.workspaceId }) });
});

tutorRouter.post('/tutor/ask/:messageId', requireAuth, (req, res) => {
  const me = user(req);
  const row = db.prepare('SELECT * FROM users WHERE id=?').get(me.id) as never;
  res.json(askTutor(row, param(req, 'messageId')));
});

tutorRouter.get('/tutor/chats', requireAuth, (req, res) => {
  res.json({ chats: listTutorChats(staffOnly(req).workspaceId) });
});

tutorRouter.get('/tutor/chats/:id', requireAuth, (req, res) => {
  const me = staffOnly(req);
  const row = db.prepare('SELECT * FROM users WHERE id=?').get(me.id) as never;
  res.json({ channel: tutorChatForStaff(row, param(req, 'id')) });
});

const settingsSchema = z.object({
  enabled: z.boolean(),
  name: z.string().trim().min(1).max(40),
  avatar: z.string().regex(/^#[0-9a-fA-F]{6},#[0-9a-fA-F]{6}$/),
  personality: z.string().max(1500),
  kbScopes: z.array(z.string()).max(12),
  dailyLimit: z.number().int().min(0).max(1000),
  model: z.string().max(120),
  webSearch: z.enum(['default', 'off', 'on']).default('off'),
  webDomains: z.array(z.string().max(200)).max(30).default([]),
  webDailyLimit: z.number().int().min(0).max(1000).default(5),
});

tutorRouter.get('/admin/tutor', requireAuth, (req, res) => {
  const me = user(req);
  if (me.role !== 'admin') throw new HttpError(403, 'Admins only');
  const bot = getBotUser(me.workspaceId);
  res.json({ settings: { ...tutorSettings(me.workspaceId), name: bot?.name ?? 'Accord AI', avatar: bot?.avatar ?? '#1264a3,#0b4f80' } });
});

tutorRouter.put(
  '/admin/tutor',
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = user(req);
    if (me.role !== 'admin') throw new HttpError(403, 'Admins only');
    const input = parse(settingsSchema, req.body);
    const bot = getBotUser(me.workspaceId);
    if (!bot) throw new HttpError(400, 'This workspace has no AI member');
    // The tutor is the workspace's AI member, so its name and picture show everywhere the AI posts.
    db.prepare('UPDATE users SET name=?, avatar=? WHERE id=?').run(input.name, input.avatar, bot.id);
    const { name: _name, avatar: _avatar, ...rest } = input;
    saveTutorSettings(me.workspaceId, { ...rest, kbScopes: normalizeTags(input.kbScopes), model: input.model.trim(), webDomains: cleanDomains(input.webDomains) });
    audit({ workspaceId: me.workspaceId, actorId: me.id, action: 'tutor.settings', targetType: 'workspace', targetId: me.workspaceId, detail: { enabled: input.enabled } });
    emitToWorkspace(me.workspaceId, 'members:update', {});
    emitToWorkspace(me.workspaceId, 'tutor:update', {});
    res.json({ settings: { ...tutorSettings(me.workspaceId), name: input.name, avatar: input.avatar } });
  }),
);
