import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';
import type { AuthedRequest } from './auth.js';
import { db, getChannel, type ChannelRow } from './db.js';
import { canAccessChannel } from './access.js';
import { HttpError } from './util.js';

export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, issue?.message || 'Invalid request');
  }
  return result.data;
}

export function param(req: Request, name: string): string {
  const value = (req.params as Record<string, string | string[]>)[name];
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export function asyncHandler(
  handler: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req as AuthedRequest, res, next)).catch(next);
  };
}

export function channelFor(req: AuthedRequest, channelId: string): ChannelRow {
  const user = req.user;
  if (!user) throw new HttpError(401, 'Not signed in');
  const channel = getChannel(channelId);
  if (!channel || channel.workspace_id !== user.workspaceId) {
    throw new HttpError(404, 'Channel not found');
  }
  if (!canAccessChannel(channel, user.id)) {
    throw new HttpError(403, 'You do not have access to this channel');
  }
  return channel;
}

export function requireAdminUser(req: AuthedRequest): void {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Admins only');
}

export function noop(_req: Request, _res: Response, next: NextFunction): void {
  next();
}
