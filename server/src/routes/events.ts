import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireReviewer, type AuthedRequest } from '../auth.js';
import { db, getChannel, getWorkspace } from '../db.js';
import { asyncHandler, param, parse } from '../http.js';
import { accessibleChannelIds } from '../access.js';
import { audit } from '../audit.js';
import { HttpError, newId, now } from '../util.js';

export const eventsRouter = Router();
eventsRouter.use(requireAuth);

eventsRouter.get('/events', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const accessible = new Set(accessibleChannelIds(user.workspaceId, user.id));
  const rows = db
    .prepare(
      `SELECT e.*, c.name AS channel_name, u.name AS creator_name
       FROM events e
       LEFT JOIN channels c ON c.id=e.channel_id
       LEFT JOIN users u ON u.id=e.created_by
       WHERE e.workspace_id=? ORDER BY e.start_at ASC`,
    )
    .all(user.workspaceId) as unknown as {
    id: string;
    channel_id: string | null;
    channel_name: string | null;
    title: string;
    description: string;
    start_at: number;
    end_at: number | null;
    location: string;
    url: string;
    creator_name: string | null;
    created_at: number;
  }[];
  res.json({
    events: rows
      .filter((row) => !row.channel_id || accessible.has(row.channel_id))
      .map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        channelName: row.channel_name,
        title: row.title,
        description: row.description,
        startAt: row.start_at,
        endAt: row.end_at,
        location: row.location,
        url: row.url,
        createdBy: row.creator_name,
        createdAt: row.created_at,
      })),
  });
});

const eventSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).default(''),
  startAt: z.number().int(),
  endAt: z.number().int().nullable().optional(),
  location: z.string().trim().max(300).default(''),
  url: z.string().trim().max(1000).default(''),
  channelId: z.string().nullable().optional(),
});

eventsRouter.post('/events', requireReviewer, (req, res) => {
  const user = (req as AuthedRequest).user!;
  const workspace = getWorkspace()!;
  const input = parse(eventSchema, req.body);
  if (input.channelId) {
    const channel = getChannel(input.channelId);
    if (!channel || channel.workspace_id !== workspace.id) throw new HttpError(404, 'Channel not found');
  }
  const id = newId();
  db.prepare(
    `INSERT INTO events
      (id,workspace_id,channel_id,title,description,start_at,end_at,location,url,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    workspace.id,
    input.channelId ?? null,
    input.title,
    input.description,
    input.startAt,
    input.endAt ?? null,
    input.location,
    input.url,
    user.id,
    now(),
  );
  audit({
    workspaceId: workspace.id,
    actorId: user.id,
    action: 'event.create',
    targetType: 'event',
    targetId: id,
    detail: { title: input.title, startAt: input.startAt },
  });
  res.status(201).json({ id });
});

eventsRouter.delete(
  '/events/:id',
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const workspace = getWorkspace()!;
    const row = db
      .prepare('SELECT * FROM events WHERE id=? AND workspace_id=?')
      .get(param(req, 'id'), workspace.id) as { id: string; created_by: string | null } | undefined;
    if (!row) throw new HttpError(404, 'Event not found');
    if (row.created_by !== user.id && user.role !== 'admin') {
      throw new HttpError(403, 'Only the creator or an admin can delete this event');
    }
    db.prepare('DELETE FROM events WHERE id=?').run(row.id);
    audit({
      workspaceId: workspace.id,
      actorId: user.id,
      action: 'event.delete',
      targetType: 'event',
      targetId: row.id,
    });
    res.json({ ok: true });
  }),
);
