import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin, type AuthedRequest } from '../auth.js';
import { db, getWorkspace } from '../db.js';
import { asyncHandler, parse, param } from '../http.js';
import { audit } from '../audit.js';
import { emitToWorkspace, syncChannelRooms } from '../realtime.js';
import { newId, now } from '../util.js';

export const groupsRouter = Router();
groupsRouter.use(requireAuth);
groupsRouter.use('/groups', requireAdmin);

function groupPayload(groupId: string) {
  const group = db.prepare('SELECT * FROM groups WHERE id=?').get(groupId) as
    | { id: string; name: string; description: string; created_at: number }
    | undefined;
  if (!group) return null;
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    createdAt: group.created_at,
    memberIds: (
      db.prepare('SELECT user_id FROM group_members WHERE group_id=?').all(group.id) as {
        user_id: string;
      }[]
    ).map((row) => row.user_id),
    channelIds: (
      db.prepare('SELECT channel_id FROM channel_groups WHERE group_id=?').all(group.id) as {
        channel_id: string;
      }[]
    ).map((row) => row.channel_id),
  };
}

function syncBoundChannels(groupId: string) {
  const channels = db
    .prepare('SELECT channel_id FROM channel_groups WHERE group_id=?')
    .all(groupId) as { channel_id: string }[];
  for (const channel of channels) syncChannelRooms(channel.channel_id);
  if (channels.length) {
    const membership = db.prepare('SELECT workspace_id FROM groups WHERE id=?').get(groupId) as
      | { workspace_id: string }
      | undefined;
    if (membership) emitToWorkspace(membership.workspace_id, 'channels:update', {});
  }
}

groupsRouter.get('/groups', (_req, res) => {
  const workspace = getWorkspace()!;
  const groups = db
    .prepare('SELECT id FROM groups WHERE workspace_id=? ORDER BY name')
    .all(workspace.id) as { id: string }[];
  res.json({ groups: groups.map((group) => groupPayload(group.id)).filter(Boolean) });
});

const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(''),
  memberIds: z.array(z.string()).max(500).default([]),
});

function replaceMembers(groupId: string, memberIds: string[]) {
  db.prepare('DELETE FROM group_members WHERE group_id=?').run(groupId);
  const add = db.prepare('INSERT OR IGNORE INTO group_members (group_id,user_id) VALUES (?,?)');
  for (const userId of new Set(memberIds)) add.run(groupId, userId);
}

groupsRouter.post('/groups', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const input = parse(groupSchema, req.body);
  const id = newId();
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO groups (id,workspace_id,name,description,created_by,created_at) VALUES (?,?,?,?,?,?)').run(
      id,
      workspace.id,
      input.name,
      input.description,
      admin.id,
      now(),
    );
    replaceMembers(id, input.memberIds);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'group.create',
    targetType: 'group',
    targetId: id,
    detail: { name: input.name },
  });
  res.status(201).json({ group: groupPayload(id) });
});

groupsRouter.patch(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const admin = (req as AuthedRequest).user!;
    const groupId = param(req, 'id');
    const existing = db
      .prepare('SELECT id FROM groups WHERE id=? AND workspace_id=?')
      .get(groupId, workspace.id);
    if (!existing) return res.status(404).json({ error: 'Group not found' });
    const input = parse(groupSchema, req.body);
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE groups SET name=?, description=? WHERE id=?').run(
        input.name,
        input.description,
        groupId,
      );
      replaceMembers(groupId, input.memberIds);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    syncBoundChannels(groupId);
    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'group.update',
      targetType: 'group',
      targetId: groupId,
      detail: { name: input.name, members: input.memberIds.length },
    });
    res.json({ group: groupPayload(groupId) });
  }),
);

groupsRouter.delete(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const admin = (req as AuthedRequest).user!;
    const groupId = param(req, 'id');
    const channels = db
      .prepare('SELECT channel_id FROM channel_groups WHERE group_id=?')
      .all(groupId) as { channel_id: string }[];
    db.prepare('DELETE FROM groups WHERE id=? AND workspace_id=?').run(groupId, workspace.id);
    for (const channel of channels) syncChannelRooms(channel.channel_id);
    emitToWorkspace(workspace.id, 'channels:update', {});
    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'group.delete',
      targetType: 'group',
      targetId: groupId,
    });
    res.json({ ok: true });
  }),
);
