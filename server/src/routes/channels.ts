import { Router } from 'express';
import { z } from 'zod';
import { cleanDomains } from '../ai/websearch.js';
import type { AuthedRequest } from '../auth.js';
import { requireAuth } from '../auth.js';
import { canAccessChannel, channelMemberIds } from '../access.js';
import { db, getChannel, getUserById } from '../db.js';
import { asyncHandler, channelFor, param, parse, requireAdminUser } from '../http.js';
import {
  emitToChannel,
  emitToUser,
  emitToWorkspace,
  joinUsersToChannel,
  joinWorkspaceToPublicChannel,
  syncChannelRooms,
} from '../realtime.js';
import { setLastRead } from '../services/messages.js';
import { listChannelsForUser, webRulesView } from '../services/channels.js';
import { HttpError, newId, normalizeTags, now } from '../util.js';
import { audit } from '../audit.js';

export const channelRouter = Router();

function cleanChannelName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 80);
}

function canInviteToChannel(channelId: string, userId: string, role: string): boolean {
  if (role === 'admin') return true;
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (channel.is_private) return false;
  if (channel.created_by === userId) return true;
  const row = db
    .prepare('SELECT can_invite FROM channel_members WHERE channel_id=? AND user_id=?')
    .get(channelId, userId) as { can_invite: number } | undefined;
  return Boolean(row?.can_invite);
}

function upsertPref(channelId: string, userId: string, patch: { starred?: boolean; leftAt?: number | null }): void {
  db.prepare(
    `INSERT INTO channel_prefs (channel_id,user_id,starred,position,left_at)
     VALUES (?,?,?,0,?)
     ON CONFLICT(channel_id,user_id) DO UPDATE SET
       starred=COALESCE(?, starred),
       left_at=?`,
  ).run(
    channelId,
    userId,
    patch.starred ? 1 : 0,
    patch.leftAt ?? null,
    patch.starred === undefined ? null : patch.starred ? 1 : 0,
    patch.leftAt === undefined ? null : patch.leftAt,
  );
}

const createChannelSchema = z.object({
  name: z.string().min(1).max(80),
  topic: z.string().max(500).optional(),
  isQuestions: z.boolean().optional(),
  isAnnouncements: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  groupIds: z.array(z.string()).max(50).optional(),
  kbScopes: z.array(z.string()).max(12).optional(),
});

channelRouter.get(
  '/channels',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    res.json({ channels: listChannelsForUser(user.workspaceId, user.id) });
  }),
);

channelRouter.post(
  '/channels',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const input = parse(createChannelSchema, req.body);
    const name = cleanChannelName(input.name);
    if (!name) throw new HttpError(400, 'Enter a valid channel name');

    if (
      (input.isQuestions ||
        input.isAnnouncements ||
        input.isPrivate ||
        (input.groupIds?.length ?? 0) > 0 ||
        (input.kbScopes?.length ?? 0) > 0) &&
      user.role !== 'admin'
    ) {
      throw new HttpError(
        403,
        'Only admins can configure private, question, announcement, grouped, or knowledge-base channels',
      );
    }

    const existing = db
      .prepare("SELECT 1 FROM channels WHERE workspace_id=? AND type='channel' AND name=?")
      .get(user.workspaceId, name);
    if (existing) throw new HttpError(409, `#${name} already exists`);

    const id = newId();
    const createdAt = now();
    const scopes = normalizeTags(input.kbScopes ?? []);
    const groupIds = input.groupIds ?? [];
    if (groupIds.length) {
      const valid = db
        .prepare(
          `SELECT id FROM groups WHERE workspace_id=? AND id IN (${groupIds.map(() => '?').join(',')})`,
        )
        .all(user.workspaceId, ...groupIds) as { id: string }[];
      if (valid.length !== groupIds.length) throw new HttpError(400, 'One or more groups were not found');
    }
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO channels
          (id,workspace_id,name,type,topic,is_questions,is_announcements,is_private,kb_scopes,created_by,created_at)
         VALUES (?,?,?,'channel',?,?,?,?,?,?,?)`,
      ).run(
        id,
        user.workspaceId,
        name,
        (input.topic ?? '').slice(0, 500),
        input.isQuestions ? 1 : 0,
        input.isAnnouncements ? 1 : 0,
        input.isPrivate ? 1 : 0,
        JSON.stringify(scopes),
        user.id,
        createdAt,
      );
      const bind = db.prepare('INSERT OR IGNORE INTO channel_groups (channel_id,group_id) VALUES (?,?)');
      for (const groupId of groupIds) bind.run(id, groupId);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    setLastRead(id, user.id, createdAt);
    if (input.isPrivate) syncChannelRooms(id);
    else joinWorkspaceToPublicChannel(user.workspaceId, id);
    emitToWorkspace(user.workspaceId, 'channel:created', { channelId: id });
    emitToWorkspace(user.workspaceId, 'channels:update', {});

    const item = listChannelsForUser(user.workspaceId, user.id).find((c) => c.id === id);
    res.status(201).json({ channel: item });
  }),
);

const updateChannelSchema = z.object({
  topic: z.string().max(500).optional(),
  isQuestions: z.boolean().optional(),
  isAnnouncements: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  groupIds: z.array(z.string()).max(50).optional(),
  kbScopes: z.array(z.string()).max(12).optional(),
  aiAutoPublish: z.boolean().optional(),
  webSearch: z.enum(['default', 'off', 'on']).optional(),
  webDomains: z.array(z.string().max(200)).max(30).optional(),
  webDailyLimit: z.number().int().min(0).max(10000).optional(),
});

channelRouter.patch(
  '/channels/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    requireAdminUser(req2);
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Only public channels can be edited');
    const input = parse(updateChannelSchema, req.body);

    if (input.topic !== undefined) {
      db.prepare('UPDATE channels SET topic=? WHERE id=?').run(input.topic.slice(0, 500), channel.id);
    }
    if (input.isQuestions !== undefined) {
      db.prepare('UPDATE channels SET is_questions=? WHERE id=?').run(
        input.isQuestions ? 1 : 0,
        channel.id,
      );
    }
    if (input.isAnnouncements !== undefined) {
      db.prepare('UPDATE channels SET is_announcements=? WHERE id=?').run(
        input.isAnnouncements ? 1 : 0,
        channel.id,
      );
    }
    if (input.aiAutoPublish !== undefined && input.aiAutoPublish !== Boolean(channel.ai_auto_publish)) {
      db.prepare('UPDATE channels SET ai_auto_publish=? WHERE id=?').run(input.aiAutoPublish ? 1 : 0, channel.id);
      audit({ workspaceId: channel.workspace_id, actorId: req2.user!.id, action: input.aiAutoPublish ? 'channel.ai_auto_publish_on' : 'channel.ai_auto_publish_off', targetType: 'channel', targetId: channel.id });
    }
    if (input.isPrivate !== undefined) {
      // Invitations to a public channel gave no special access, so they must not open it once private.
      if (input.isPrivate && !channel.is_private) {
        db.prepare('UPDATE channel_members SET invited=0 WHERE channel_id=?').run(channel.id);
      }
      db.prepare('UPDATE channels SET is_private=? WHERE id=?').run(
        input.isPrivate ? 1 : 0,
        channel.id,
      );
    }
    if (input.groupIds !== undefined) {
      if (input.groupIds.length) {
        const valid = db
          .prepare(
            `SELECT id FROM groups WHERE workspace_id=? AND id IN (${input.groupIds.map(() => '?').join(',')})`,
          )
          .all(channel.workspace_id, ...input.groupIds) as { id: string }[];
        if (valid.length !== input.groupIds.length) {
          throw new HttpError(400, 'One or more groups were not found');
        }
      }
      db.prepare('DELETE FROM channel_groups WHERE channel_id=?').run(channel.id);
      const bind = db.prepare('INSERT OR IGNORE INTO channel_groups (channel_id,group_id) VALUES (?,?)');
      for (const groupId of input.groupIds) bind.run(channel.id, groupId);
    }
    if (input.webSearch !== undefined || input.webDomains !== undefined || input.webDailyLimit !== undefined) {
      db.prepare('UPDATE channels SET web_search=?, web_domains=?, web_daily_limit=? WHERE id=?').run(
        input.webSearch ?? channel.web_search,
        input.webDomains !== undefined ? JSON.stringify(cleanDomains(input.webDomains)) : channel.web_domains,
        input.webDailyLimit ?? channel.web_daily_limit,
        channel.id,
      );
      audit({ workspaceId: channel.workspace_id, actorId: req2.user!.id, action: 'channel.web_search', targetType: 'channel', targetId: channel.id, detail: { mode: input.webSearch ?? channel.web_search } });
    }
    if (input.kbScopes !== undefined) {
      db.prepare('UPDATE channels SET kb_scopes=? WHERE id=?').run(
        JSON.stringify(normalizeTags(input.kbScopes)),
        channel.id,
      );
    }

    const updated = getChannel(channel.id)!;
    const payload = {
      id: updated.id,
      topic: updated.topic,
      isQuestions: Boolean(updated.is_questions),
      isAnnouncements: Boolean(updated.is_announcements),
      aiAutoPublish: Boolean(updated.ai_auto_publish),
      isPrivate: Boolean(updated.is_private),
      groupIds: (
        db.prepare('SELECT group_id FROM channel_groups WHERE channel_id=?').all(channel.id) as {
          group_id: string;
        }[]
      ).map((row) => row.group_id),
      kbScopes: JSON.parse(updated.kb_scopes) as string[],
      ...webRulesView(updated),
    };
    if (input.isPrivate !== undefined || input.groupIds !== undefined) {
      syncChannelRooms(channel.id);
      emitToWorkspace(channel.workspace_id, 'channels:update', {});
    }
    emitToChannel(channel.id, 'channel:updated', payload);
    res.json({ channel: payload });
  }),
);

channelRouter.get(
  '/channels/browse',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const rows = db
      .prepare(
        `SELECT c.id,c.name,c.topic,c.created_at,
           (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id=c.id) AS member_count,
           (SELECT left_at FROM channel_prefs p WHERE p.channel_id=c.id AND p.user_id=?) AS left_at
         FROM channels c
         WHERE c.workspace_id=? AND c.type='channel' AND c.is_private=0 AND c.deleted_at IS NULL
         ORDER BY c.name`,
      )
      .all(user.id, user.workspaceId) as {
      id: string;
      name: string;
      topic: string;
      created_at: number;
      member_count: number;
      left_at: number | null;
    }[];
    res.json({
      channels: rows.map((row) => ({
        id: row.id,
        name: row.name,
        topic: row.topic ?? '',
        createdAt: row.created_at,
        memberCount: Number(row.member_count) || 0,
        joined: !row.left_at,
      })),
    });
  }),
);

channelRouter.post(
  '/channels/:id/star',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Only channels can be starred');
    const existing = db
      .prepare('SELECT starred FROM channel_prefs WHERE channel_id=? AND user_id=?')
      .get(channel.id, req2.user!.id) as { starred: number } | undefined;
    const starred = !existing?.starred;
    upsertPref(channel.id, req2.user!.id, { starred });
    emitToUser(req2.user!.id, 'channels:update', {});
    res.json({ starred });
  }),
);

const moveSchema = z.object({ direction: z.enum(['up', 'down']) });

channelRouter.post(
  '/channels/:id/move',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Only channels can be moved');
    const input = parse(moveSchema, req.body);
    const allChannels = listChannelsForUser(req2.user!.workspaceId, req2.user!.id).filter(
      (item) => item.type === 'channel',
    );
    const current = allChannels.find((item) => item.id === channel.id);
    const ordered = allChannels.filter((item) => item.starred === current?.starred);
    const index = ordered.findIndex((item) => item.id === channel.id);
    const swapWith = input.direction === 'up' ? index - 1 : index + 1;
    if (index >= 0 && swapWith >= 0 && swapWith < ordered.length) {
      [ordered[index], ordered[swapWith]] = [ordered[swapWith]!, ordered[index]!];
      const bind = db.prepare(
        `INSERT INTO channel_prefs (channel_id,user_id,starred,position) VALUES (?,?,0,?)
         ON CONFLICT(channel_id,user_id) DO UPDATE SET position=excluded.position`,
      );
      ordered.forEach((item, position) => bind.run(item.id, req2.user!.id, position));
    }
    emitToUser(req2.user!.id, 'channels:update', {});
    res.json({ ok: true });
  }),
);

const inviteSchema = z.object({ userIds: z.array(z.string().min(1)).min(1).max(50) });

channelRouter.post(
  '/channels/:id/members',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Use a direct message instead');
    if (!canInviteToChannel(channel.id, req2.user!.id, req2.user!.role)) {
      throw new HttpError(403, 'You do not have permission to invite members');
    }
    const input = parse(inviteSchema, req.body);
    const ids = [...new Set(input.userIds)];
    const valid = db
      .prepare(
        `SELECT id FROM users WHERE workspace_id=? AND role != 'bot' AND disabled=0
         AND id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(channel.workspace_id, ...ids) as { id: string }[];
    if (valid.length !== ids.length) throw new HttpError(400, 'One or more members were not found');
    const bind = db.prepare(
      `INSERT INTO channel_members (channel_id,user_id,last_read_at,can_invite,invited) VALUES (?,?,?,0,1)
       ON CONFLICT(channel_id,user_id) DO UPDATE SET invited=1`,
    );
    for (const id of ids) {
      bind.run(channel.id, id, now());
      upsertPref(channel.id, id, { leftAt: null });
    }
    audit({
      workspaceId: channel.workspace_id,
      actorId: req2.user!.id,
      action: 'channel.invite',
      targetType: 'channel',
      targetId: channel.id,
      detail: { userIds: ids },
    });
    joinUsersToChannel(channel.id, ids);
    for (const id of ids) emitToUser(id, 'channels:update', {});
    emitToChannel(channel.id, 'channel:members', { channelId: channel.id });
    res.json({ ok: true, added: ids.length });
  }),
);

// Who is in a channel: anyone who can open the channel may see it (they already see who posts there).
// How each person got in (invited, a group, admin) is for admins only.
channelRouter.get(
  '/channels/:id/members',
  requireAuth,
  asyncHandler(async (req, res) => {
    const channel = channelFor(req as AuthedRequest, param(req, 'id'));
    const ids = channelMemberIds(channel).filter((id) => getUserById(id)?.role !== 'bot');
    if (req.user!.role !== 'admin') {
      res.json({ members: ids.map((id) => ({ id })) });
      return;
    }
    const invited = new Set(
      (db.prepare('SELECT user_id FROM channel_members WHERE channel_id=? AND invited=1').all(channel.id) as {
        user_id: string;
      }[]).map((row) => row.user_id),
    );
    const members = ids.map((id) => ({
      id,
      access: getUserById(id)?.role === 'admin' ? 'admin' : invited.has(id) ? 'invited' : 'group',
    }));
    res.json({ members });
  }),
);

channelRouter.delete(
  '/channels/:id/members/:userId',
  requireAuth,
  asyncHandler(async (req, res) => {
    requireAdminUser(req);
    const channel = channelFor(req, param(req, 'id'));
    const userId = param(req, 'userId');
    if (channel.type !== 'channel' || !channel.is_private) {
      throw new HttpError(400, 'Everyone can read a public channel');
    }
    db.prepare('UPDATE channel_members SET invited=0 WHERE channel_id=? AND user_id=?').run(channel.id, userId);
    syncChannelRooms(channel.id);
    audit({
      workspaceId: channel.workspace_id,
      actorId: req.user!.id,
      action: 'channel.member_remove',
      targetType: 'channel',
      targetId: channel.id,
      detail: { userId },
    });
    emitToUser(userId, 'channels:update', {});
    res.json({ ok: true, stillHasAccess: canAccessChannel(channel, userId) });
  }),
);

channelRouter.post(
  '/channels/:id/leave',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Direct messages cannot be left');
    upsertPref(channel.id, req2.user!.id, { leftAt: now() });
    syncChannelRooms(channel.id);
    emitToUser(req2.user!.id, 'channels:update', {});
    res.json({ ok: true });
  }),
);

channelRouter.post(
  '/channels/:id/join',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = getChannel(param(req, 'id'));
    if (!channel || channel.workspace_id !== req2.user!.workspaceId || channel.deleted_at) {
      throw new HttpError(404, 'Channel not found');
    }
    if (channel.type !== 'channel' || channel.is_private) {
      throw new HttpError(403, 'Ask an admin to invite you to this private channel');
    }
    upsertPref(channel.id, req2.user!.id, { leftAt: null });
    syncChannelRooms(channel.id);
    emitToUser(req2.user!.id, 'channels:update', {});
    res.json({ ok: true });
  }),
);

channelRouter.delete(
  '/channels/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    requireAdminUser(req2);
    const channel = channelFor(req2, param(req, 'id'));
    if (channel.type !== 'channel') throw new HttpError(400, 'Only channels can be deleted');
    const deletedName = `${channel.name.slice(0, 58)}--deleted-${channel.id.slice(0, 8)}`;
    db.prepare('UPDATE channels SET deleted_at=?, name=? WHERE id=?').run(now(), deletedName, channel.id);
    syncChannelRooms(channel.id);
    audit({
      workspaceId: channel.workspace_id,
      actorId: req2.user!.id,
      action: 'channel.delete',
      targetType: 'channel',
      targetId: channel.id,
      detail: { name: channel.name },
    });
    emitToWorkspace(channel.workspace_id, 'channels:update', {});
    res.json({ ok: true });
  }),
);

channelRouter.post(
  '/channels/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const req2 = req as AuthedRequest;
    const channel = channelFor(req2, param(req, 'id'));
    setLastRead(channel.id, req2.user!.id);
    res.json({ ok: true });
  }),
);

const dmSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(8),
});

channelRouter.post(
  '/dms',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const input = parse(dmSchema, req.body);
    const ids = [...new Set([user.id, ...input.userIds])];
    if (ids.length < 2) throw new HttpError(400, 'Pick at least one other person');

    const placeholders = ids.map(() => '?').join(',');
    const found = db
      .prepare(
        `SELECT id, disabled FROM users WHERE workspace_id=? AND role != 'bot' AND id IN (${placeholders})`,
      )
      .all(user.workspaceId, ...ids) as { id: string; disabled: number }[];
    if (found.length !== ids.length || found.some((u) => u.disabled)) {
      throw new HttpError(404, 'One or more members were not found');
    }

    const dmKey = [...ids].sort().join(':');
    const existing = db
      .prepare("SELECT id FROM channels WHERE workspace_id=? AND type='dm' AND dm_key=?")
      .get(user.workspaceId, dmKey) as { id: string } | undefined;
    if (existing) {
      const item = listChannelsForUser(user.workspaceId, user.id).find((c) => c.id === existing.id);
      return res.json({ channel: item });
    }

    const id = newId();
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,dm_key,created_by,created_at)
         VALUES (?,?,'dm','dm','',0,'[]',?,?,?)`,
      ).run(id, user.workspaceId, dmKey, user.id, now());
      const insertMember = db.prepare(
        'INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)',
      );
      for (const memberId of ids) insertMember.run(id, memberId, now());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    joinUsersToChannel(id, ids);
    for (const memberId of ids) emitToUser(memberId, 'channel:created', { channelId: id });
    const item = listChannelsForUser(user.workspaceId, user.id).find((c) => c.id === id);
    res.status(201).json({ channel: item });
  }),
);
