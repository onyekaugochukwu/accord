/**
 * Huddles: live audio (and optional video and screen sharing) for a channel or DM.
 * Everyone connects to everyone over WebRTC, which works well for a handful of people. The server only
 * keeps track of who is in each huddle and passes connection messages between them; no audio or video
 * goes through it. A TURN relay (coturn) carries media for people whose networks block direct links.
 * Keeping the transport behind these events means a media server can replace the mesh later.
 */
import { createHmac } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { getChannel, getUserById } from './db.js';
import { canAccessChannel } from './access.js';
import { env } from './env.js';
import { insertMessage } from './services/messages.js';
import { now } from './util.js';

export interface HuddleMedia {
  muted: boolean;
  video: boolean;
  screen: boolean;
}

interface Participant extends HuddleMedia {
  userId: string;
  socketId: string;
  joinedAt: number;
}

interface Huddle {
  channelId: string;
  workspaceId: string;
  startedAt: number;
  startedBy: string;
  people: Map<string, Participant>;
}

const huddles = new Map<string, Huddle>();

export function iceServers(userId: string): RTCIceServerLike[] {
  const servers: RTCIceServerLike[] = [];
  if (env.huddles.stunUrls.length) servers.push({ urls: env.huddles.stunUrls });
  if (env.huddles.turnUrls.length && env.huddles.turnSecret) {
    // coturn's "TURN REST API" logins: valid for 12 hours, made from the shared secret.
    const username = `${Math.floor(now() / 1000) + 12 * 3600}:${userId}`;
    const credential = createHmac('sha1', env.huddles.turnSecret).update(username).digest('base64');
    servers.push({ urls: env.huddles.turnUrls, username, credential });
  }
  return servers;
}

interface RTCIceServerLike {
  urls: string[];
  username?: string;
  credential?: string;
}

function publicState(huddle: Huddle | undefined, channelId: string) {
  return {
    channelId,
    startedAt: huddle?.startedAt ?? null,
    people: huddle
      ? [...huddle.people.values()].map(({ userId, muted, video, screen, joinedAt }) => ({ userId, muted, video, screen, joinedAt }))
      : [],
    max: env.huddles.maxPeople,
  };
}

/** Active huddles the user can see, for when the app (re)connects. */
export function huddlesFor(workspaceId: string, userId: string) {
  return [...huddles.values()]
    .filter((huddle) => huddle.workspaceId === workspaceId)
    .filter((huddle) => {
      const channel = getChannel(huddle.channelId);
      return channel ? canAccessChannel(channel, userId) : false;
    })
    .map((huddle) => publicState(huddle, huddle.channelId));
}

function minutes(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m === 1 ? '1 minute' : `${m} minutes`;
}

export function registerHuddleEvents(io: Server, socket: Socket, user: { id: string; workspaceId: string; name: string }) {
  const announce = (huddle: Huddle | undefined, channelId: string) =>
    io.to(`ch:${channelId}`).emit('huddle:state', publicState(huddle, channelId));

  const leave = (channelId: string, reason: 'left' | 'disconnected' | 'replaced' = 'left') => {
    const huddle = huddles.get(channelId);
    const me = huddle?.people.get(user.id);
    if (!huddle || !me || (reason !== 'replaced' && me.socketId !== socket.id)) return;
    huddle.people.delete(user.id);
    socket.leave(`huddle:${channelId}`);
    io.to(`huddle:${channelId}`).emit('huddle:left', { channelId, userId: user.id });
    if (!huddle.people.size) {
      huddles.delete(channelId);
      const length = now() - huddle.startedAt;
      // A note in the channel, so people who missed it can see it happened.
      if (length > 15_000) {
        insertMessage({
          channelId,
          userId: huddle.startedBy,
          body: `Huddle ended after ${minutes(length)}.`,
          kind: 'system',
          metadata: { huddle: 'ended', durationMs: length },
        });
      }
    }
    announce(huddles.get(channelId), channelId);
  };

  socket.on('huddle:list', (_payload: unknown, ack?: (value: unknown) => void) => {
    if (typeof ack === 'function') ack({ huddles: huddlesFor(user.workspaceId, user.id) });
  });

  socket.on('huddle:join', (payload: { channelId?: string; media?: Partial<HuddleMedia> }, ack?: (value: unknown) => void) => {
    const reply = typeof ack === 'function' ? ack : () => undefined;
    const channelId = String(payload?.channelId ?? '');
    const channel = getChannel(channelId);
    const person = getUserById(user.id);
    if (!channel || channel.workspace_id !== user.workspaceId || !person || person.disabled || !canAccessChannel(channel, user.id)) {
      return reply({ error: 'You can’t join a huddle here.' });
    }
    if (channel.is_announcements && person.role !== 'admin') return reply({ error: 'Huddles are off in announcement channels.' });
    // One huddle at a time per person: joining here leaves any other.
    for (const other of huddles.values()) {
      if (other.channelId !== channelId && other.people.has(user.id)) {
        const old = other.people.get(user.id)!;
        if (old.socketId === socket.id) leave(other.channelId);
      }
    }
    let huddle = huddles.get(channelId);
    if (huddle && !huddle.people.has(user.id) && huddle.people.size >= env.huddles.maxPeople) {
      return reply({ error: `This huddle is full (${env.huddles.maxPeople} people).` });
    }
    const started = !huddle;
    if (!huddle) {
      huddle = { channelId, workspaceId: user.workspaceId, startedAt: now(), startedBy: user.id, people: new Map() };
      huddles.set(channelId, huddle);
    }
    // Joining again from another tab or device takes over from the old one.
    const previous = huddle.people.get(user.id);
    if (previous && previous.socketId !== socket.id) {
      io.to(previous.socketId).emit('huddle:ended-here', { channelId, reason: 'joined elsewhere' });
      io.in(previous.socketId).socketsLeave(`huddle:${channelId}`);
      io.to(`huddle:${channelId}`).emit('huddle:left', { channelId, userId: user.id });
    }
    const others = [...huddle.people.values()].filter((p) => p.userId !== user.id).map((p) => p.userId);
    huddle.people.set(user.id, {
      userId: user.id,
      socketId: socket.id,
      joinedAt: now(),
      muted: Boolean(payload?.media?.muted),
      video: Boolean(payload?.media?.video),
      screen: false,
    });
    socket.join(`huddle:${channelId}`);
    if (started) {
      insertMessage({
        channelId,
        userId: user.id,
        body: `${user.name} started a huddle.`,
        kind: 'system',
        metadata: { huddle: 'started' },
      });
    }
    socket.to(`huddle:${channelId}`).emit('huddle:joined', { channelId, userId: user.id });
    announce(huddle, channelId);
    // The newcomer calls everyone already there.
    reply({ ok: true, iceServers: iceServers(user.id), relayOnly: env.huddles.relayOnly && env.huddles.turnUrls.length > 0, peers: others, state: publicState(huddle, channelId) });
  });

  socket.on('huddle:signal', (payload: { channelId?: string; to?: string; data?: unknown }) => {
    const huddle = huddles.get(String(payload?.channelId ?? ''));
    const me = huddle?.people.get(user.id);
    const them = huddle?.people.get(String(payload?.to ?? ''));
    if (!huddle || !me || me.socketId !== socket.id || !them) return;
    // Offers, answers and network candidates are small; anything large is not a signal.
    if (JSON.stringify(payload.data ?? null).length > 64_000) return;
    io.to(them.socketId).emit('huddle:signal', { channelId: huddle.channelId, from: user.id, data: payload.data });
  });

  socket.on('huddle:media', (payload: { channelId?: string } & Partial<HuddleMedia>) => {
    const huddle = huddles.get(String(payload?.channelId ?? ''));
    const me = huddle?.people.get(user.id);
    if (!huddle || !me || me.socketId !== socket.id) return;
    if (typeof payload.muted === 'boolean') me.muted = payload.muted;
    if (typeof payload.video === 'boolean') me.video = payload.video;
    if (typeof payload.screen === 'boolean') me.screen = payload.screen;
    announce(huddle, huddle.channelId);
  });

  socket.on('huddle:leave', (payload: { channelId?: string }) => leave(String(payload?.channelId ?? '')));

  socket.on('disconnect', () => {
    for (const huddle of [...huddles.values()]) {
      if (huddle.people.get(user.id)?.socketId === socket.id) leave(huddle.channelId, 'disconnected');
    }
  });
}

/** For tests. */
export function resetHuddles(): void {
  huddles.clear();
}
