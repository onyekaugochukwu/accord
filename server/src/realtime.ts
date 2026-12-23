import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { db, getWorkspaceById, type WorkspaceRow } from './db.js';
import { accessibleChannelIds, canAccessChannel } from './access.js';
import { parseCookies, userFromToken, SESSION_COOKIE, type AuthUser } from './auth.js';
import { now } from './util.js';
import { registerHuddleEvents } from './huddles.js';
import { registerPairEvents } from './pair.js';

let io: Server | null = null;
const online = new Map<string, number>();

interface SocketUser extends AuthUser {
  workspace?: WorkspaceRow;
}

export function initRealtime(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 1e6,
  });

  io.use((socket, next) => {
    const token = parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE];
    const user = userFromToken(token);
    if (!user || !user.emailVerified || user.mustChangePassword) return next(new Error('unauthorized'));
    const workspace = getWorkspaceById(user.workspaceId);
    if (!workspace) return next(new Error('unauthorized'));
    if (workspace.disabled_at) return next(new Error('workspace_disabled'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as SocketUser;
    const workspaceId = user.workspaceId;

    socket.join(`user:${user.id}`);
    socket.join(`ws:${workspaceId}`);
    if (user.role === 'admin') socket.join(`admins:${workspaceId}`);

    for (const channelId of accessibleChannelIds(workspaceId, user.id)) {
      socket.join(`ch:${channelId}`);
    }

    const previous = online.get(user.id) ?? 0;
    online.set(user.id, previous + 1);
    if (previous === 0) {
      io?.to(`ws:${workspaceId}`).emit('presence', { userId: user.id, online: true });
    }
    socket.emit('presence:init', { userIds: [...online.keys()] });
    registerHuddleEvents(io!, socket, { id: user.id, workspaceId, name: user.name });
    registerPairEvents(io!, socket, { id: user.id, workspaceId, name: user.name });

    const typingLast = new Map<string, number>();
    socket.on('typing', (payload: { channelId?: string }) => {
      const channelId = payload?.channelId;
      if (!channelId) return;
      const last = typingLast.get(channelId) ?? 0;
      if (now() - last < 1200) return;
      typingLast.set(channelId, now());
      const channel = db
        .prepare('SELECT * FROM channels WHERE id=? AND workspace_id=? AND deleted_at IS NULL')
        .get(channelId, workspaceId) as import('./db.js').ChannelRow | undefined;
      if (!channel || !canAccessChannel(channel, user.id)) return;
      socket.to(`ch:${channelId}`).emit('typing', {
        channelId,
        userId: user.id,
        name: user.name,
      });
    });

    socket.on('disconnect', () => {
      const count = (online.get(user.id) ?? 1) - 1;
      if (count <= 0) {
        online.delete(user.id);
        io?.to(`ws:${workspaceId}`).emit('presence', { userId: user.id, online: false });
      } else {
        online.set(user.id, count);
      }
    });
  });

  return io;
}

export function onlineUserIds(): string[] {
  return [...online.keys()];
}

export function isOnline(userId: string): boolean {
  return (online.get(userId) ?? 0) > 0;
}

export function emitToChannel(channelId: string, event: string, payload: unknown): void {
  io?.to(`ch:${channelId}`).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(`user:${userId}`).emit(event, payload);
}

export function emitToAdmins(workspaceId: string, event: string, payload: unknown): void {
  io?.to(`admins:${workspaceId}`).emit(event, payload);
}

export function emitToWorkspace(workspaceId: string, event: string, payload: unknown): void {
  io?.to(`ws:${workspaceId}`).emit(event, payload);
}

export function joinUsersToChannel(channelId: string, userIds: string[]): void {
  for (const userId of userIds) {
    io?.in(`user:${userId}`).socketsJoin(`ch:${channelId}`);
  }
}

export function joinWorkspaceToPublicChannel(workspaceId: string, channelId: string): void {
  io?.in(`ws:${workspaceId}`).socketsJoin(`ch:${channelId}`);
}

export function syncChannelRooms(channelId: string): void {
  const channel = db.prepare('SELECT * FROM channels WHERE id=?').get(channelId) as
    | import('./db.js').ChannelRow
    | undefined;
  if (!channel || !io) {
    io?.in(`ch:${channelId}`).socketsLeave(`ch:${channelId}`);
    return;
  }
  if (channel.deleted_at) {
    io.in(`ch:${channelId}`).socketsLeave(`ch:${channelId}`);
    return;
  }
  const users = db
    .prepare("SELECT id FROM users WHERE workspace_id=? AND disabled=0 AND role != 'bot'")
    .all(channel.workspace_id) as { id: string }[];
  for (const user of users) {
    const room = io.in(`user:${user.id}`);
    if (canAccessChannel(channel, user.id)) room.socketsJoin(`ch:${channelId}`);
    else room.socketsLeave(`ch:${channelId}`);
  }
}

export function syncUserAdminRoom(userId: string, workspaceId: string, isAdmin: boolean): void {
  if (!io) return;
  if (isAdmin) io.in(`user:${userId}`).socketsJoin(`admins:${workspaceId}`);
  else io.in(`user:${userId}`).socketsLeave(`admins:${workspaceId}`);
}

export function disconnectUserSockets(userId: string): void {
  io?.in(`user:${userId}`).disconnectSockets(true);
}

export function disconnectWorkspaceSockets(workspaceId: string): void {
  io?.in(`ws:${workspaceId}`).disconnectSockets(true);
}

export function emitNotice(
  userId: string,
  notice: { text: string; kind?: 'info' | 'warn' | 'success'; channelId?: string; threadId?: string },
): void {
  emitToUser(userId, 'notice', { id: crypto.randomUUID(), ...notice, createdAt: now() });
}
