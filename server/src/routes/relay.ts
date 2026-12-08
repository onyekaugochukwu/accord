import express, { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { getChannel } from '../db.js';
import { asyncHandler, param } from '../http.js';
import { canAccessChannel } from '../access.js';
import { createRelay, getRelay } from '../relay.js';
import { HttpError } from '../util.js';

export const relayRouter = Router();

relayRouter.post(
  '/relay',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '26mb' }),
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const channelId = String(req.query.channelId ?? '');
    const channel = getChannel(channelId);
    if (!channel || channel.workspace_id !== user.workspaceId || !canAccessChannel(channel, user.id)) {
      throw new HttpError(403, 'You cannot share files into this channel');
    }
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!body.length) throw new HttpError(400, 'No file data was received');
    const entry = createRelay({
      workspaceId: user.workspaceId,
      channelId: channel.id,
      uploaderId: user.id,
      name: decodeURIComponent(String(req.query.name ?? 'file')),
      mime: decodeURIComponent(String(req.query.mime ?? 'application/octet-stream')),
      data: body,
    });
    res.status(201).json({ relayId: entry.id, expiresAt: entry.expiresAt });
  }),
);

relayRouter.get(
  '/relay/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    const entry = getRelay(param(req, 'id'));
    if (!entry || entry.workspaceId !== user.workspaceId) {
      throw new HttpError(404, 'This temporary file has expired or does not exist');
    }
    const channel = getChannel(entry.channelId);
    if (!channel || !canAccessChannel(channel, user.id)) {
      throw new HttpError(403, 'You do not have access to this file');
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(entry.data.length));
    res.send(entry.data);
  }),
);
