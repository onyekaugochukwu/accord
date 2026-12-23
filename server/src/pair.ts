/**
 * PairPal: a shared code editor for a channel or DM, with the code run in one person's browser.
 *
 * Everyone edits one document together (Yjs; the server keeps the document so late joiners get it,
 * and relays everyone's cursors). Pressing Run sends the current code to the host. The host's
 * browser runs it in a hidden frame of pycode (Python), arr (R) or dbify (SQL) and sends every
 * piece of output back here, and the server passes it to everyone in the session. The server
 * never runs code. Screen sharing uses the channel's huddle.
 */
import type { Server, Socket } from 'socket.io';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { getChannel, getUserById } from './db.js';
import { canAccessChannel } from './access.js';
import { env } from './env.js';
import { insertMessage } from './services/messages.js';
import { now } from './util.js';

export type PairLang = 'python' | 'r' | 'sql';
export type SqlEngine = 'sqlite' | 'duckdb' | 'postgres';
const LANGS: PairLang[] = ['python', 'r', 'sql'];
const ENGINES: SqlEngine[] = ['sqlite', 'duckdb', 'postgres'];
const LANG_NAME: Record<PairLang, string> = { python: 'Python', r: 'R', sql: 'SQL' };

/** What the runner may send back (see the runner protocol in pycode, arr and dbify). */
const OUTPUT_TYPES = new Set(['stream', 'display', 'error', 'input', 'status', 'done']);
const MAX_OUTPUT_MESSAGE = 2_000_000; // a plot is a few hundred KB
const MAX_OUTPUT_TOTAL = 12_000_000; // older output is dropped past this
const MAX_DOC_UPDATE = 256_000;
const MAX_DOC_CHARS = 200_000;
const MAX_PENDING_RUNS = 5;
/** Code from a session that ended is kept this long, so starting again picks it up. */
const KEEP_CODE_MS = 6 * 3600_000;

interface Person {
  userId: string;
  socketId: string;
  joinedAt: number;
}

interface OutputEntry {
  seq: number;
  size: number;
  msg: Record<string, unknown>;
}

interface Session {
  channelId: string;
  workspaceId: string;
  startedAt: number;
  startedBy: string;
  lang: PairLang;
  sqlEngine: SqlEngine;
  hostId: string;
  /** What the host's runner reported: version and what it can do. Null while it's loading. */
  runner: Record<string, unknown> | null;
  people: Map<string, Person>;
  doc: Y.Doc;
  awareness: Awareness;
  /** Awareness client ids each socket has sent, so their cursors go when they leave. */
  clients: Map<string, Set<number>>;
  outputs: OutputEntry[];
  outputBytes: number;
  seq: number;
  runSeq: number;
  pending: Set<string>;
}

const sessions = new Map<string, Session>();
const savedCode = new Map<string, { code: string; lang: PairLang; at: number }>();

function code(session: Session): string {
  return session.doc.getText('code').toString();
}

function publicState(session: Session | undefined, channelId: string) {
  return {
    channelId,
    active: Boolean(session),
    startedAt: session?.startedAt ?? null,
    lang: session?.lang ?? null,
    sqlEngine: session?.sqlEngine ?? null,
    hostId: session?.hostId ?? null,
    runner: session?.runner ?? null,
    running: session ? [...session.pending] : [],
    people: session ? [...session.people.values()].map(({ userId, joinedAt }) => ({ userId, joinedAt })) : [],
    max: env.pair.maxPeople,
  };
}

/** The runner pages, for the client. Only languages with an address are offered. */
export function pairConfig() {
  return {
    runners: Object.fromEntries(Object.entries(env.pair.runners).filter(([, url]) => url)),
    maxPeople: env.pair.maxPeople,
  };
}

/** Active sessions the user can see, for when the app (re)connects. */
export function pairSessionsFor(workspaceId: string, userId: string) {
  return [...sessions.values()]
    .filter((s) => s.workspaceId === workspaceId)
    .filter((s) => {
      const channel = getChannel(s.channelId);
      return channel ? canAccessChannel(channel, userId) : false;
    })
    .map((s) => publicState(s, s.channelId));
}

function minutes(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m === 1 ? '1 minute' : `${m} minutes`;
}

function bytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

export function registerPairEvents(io: Server, socket: Socket, user: { id: string; workspaceId: string; name: string }) {
  const room = (channelId: string) => `pair:${channelId}`;
  const announce = (channelId: string) => io.to(`ch:${channelId}`).emit('pair:state', publicState(sessions.get(channelId), channelId));

  /** The session this socket is in, by channel. */
  const mine = (payload: { channelId?: unknown } | undefined) => {
    const session = sessions.get(String(payload?.channelId ?? ''));
    const me = session?.people.get(user.id);
    return session && me && me.socketId === socket.id ? session : null;
  };
  const isHost = (session: Session) => session.hostId === user.id && session.people.get(user.id)?.socketId === socket.id;
  const hostSocket = (session: Session) => session.people.get(session.hostId)?.socketId ?? null;

  const addOutput = (session: Session, msg: Record<string, unknown>) => {
    const size = JSON.stringify(msg).length;
    const entry = { seq: ++session.seq, size, msg };
    session.outputs.push(entry);
    session.outputBytes += size;
    while (session.outputBytes > MAX_OUTPUT_TOTAL && session.outputs.length > 1) {
      session.outputBytes -= session.outputs.shift()!.size;
    }
    io.to(room(session.channelId)).emit('pair:output', { channelId: session.channelId, seq: entry.seq, msg });
  };

  const setHost = (session: Session, userId: string, why: string) => {
    session.hostId = userId;
    session.runner = null;
    session.pending.clear();
    addOutput(session, { type: 'note', text: why });
    announce(session.channelId);
  };

  const leave = (channelId: string, reason: 'left' | 'disconnected' = 'left') => {
    const session = sessions.get(channelId);
    const me = session?.people.get(user.id);
    if (!session || !me || me.socketId !== socket.id) return;
    session.people.delete(user.id);
    socket.leave(room(channelId));
    const ids = session.clients.get(socket.id);
    session.clients.delete(socket.id);
    if (ids?.size) removeAwarenessStates(session.awareness, [...ids], 'left');
    if (!session.people.size) {
      sessions.delete(channelId);
      const text = code(session);
      if (text.trim()) savedCode.set(channelId, { code: text, lang: session.lang, at: now() });
      const length = now() - session.startedAt;
      if (length > 15_000) {
        insertMessage({
          channelId,
          userId: session.startedBy,
          body: `PairPal session ended after ${minutes(length)}.`,
          kind: 'system',
          metadata: { pair: 'ended', durationMs: length },
        });
      }
      session.doc.destroy();
      session.awareness.destroy();
    } else if (session.hostId === user.id) {
      // The host's browser ran the code: the person who has been here longest takes over.
      const next = [...session.people.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0]!;
      const name = getUserById(next.userId)?.name ?? 'Someone';
      setHost(session, next.userId, `${user.name} ${reason === 'disconnected' ? 'lost connection' : 'left'}. Code now runs in ${name}’s browser.`);
      return;
    }
    announce(channelId);
  };

  socket.on('pair:list', (_payload: unknown, ack?: (value: unknown) => void) => {
    if (typeof ack === 'function') ack({ sessions: pairSessionsFor(user.workspaceId, user.id), config: pairConfig() });
  });

  socket.on('pair:join', (payload: { channelId?: string; lang?: string; sqlEngine?: string }, ack?: (value: unknown) => void) => {
    const reply = typeof ack === 'function' ? ack : () => undefined;
    const channelId = String(payload?.channelId ?? '');
    const channel = getChannel(channelId);
    const person = getUserById(user.id);
    if (!channel || channel.workspace_id !== user.workspaceId || !person || person.disabled || !canAccessChannel(channel, user.id)) {
      return reply({ error: 'You can’t start PairPal here.' });
    }
    if (channel.is_announcements && person.role !== 'admin') return reply({ error: 'PairPal is off in announcement channels.' });
    const config = pairConfig();
    let session = sessions.get(channelId);
    if (session && !session.people.has(user.id) && session.people.size >= env.pair.maxPeople) {
      return reply({ error: `This PairPal session is full (${env.pair.maxPeople} people).` });
    }
    const started = !session;
    if (!session) {
      const wanted = LANGS.includes(payload?.lang as PairLang) ? (payload!.lang as PairLang) : null;
      const saved = savedCode.get(channelId);
      const keep = saved && now() - saved.at < KEEP_CODE_MS ? saved : null;
      const lang = wanted ?? keep?.lang ?? 'python';
      if (!(config.runners as Record<string, string>)[lang]) return reply({ error: `${LANG_NAME[lang]} isn’t set up on this server.` });
      const doc = new Y.Doc();
      if (keep && keep.lang === lang) doc.getText('code').insert(0, keep.code);
      savedCode.delete(channelId);
      const awareness = new Awareness(doc);
      awareness.setLocalState(null); // the server has no cursor of its own
      session = {
        channelId,
        workspaceId: user.workspaceId,
        startedAt: now(),
        startedBy: user.id,
        lang,
        sqlEngine: ENGINES.includes(payload?.sqlEngine as SqlEngine) ? (payload!.sqlEngine as SqlEngine) : 'sqlite',
        hostId: user.id,
        runner: null,
        people: new Map(),
        doc,
        awareness,
        clients: new Map(),
        outputs: [],
        outputBytes: 0,
        seq: 0,
        runSeq: 0,
        pending: new Set(),
      };
      sessions.set(channelId, session);
    }
    // Joining again from another tab or device takes over from the old one.
    const previous = session.people.get(user.id);
    if (previous && previous.socketId !== socket.id) {
      io.to(previous.socketId).emit('pair:ended-here', { channelId, reason: 'joined elsewhere' });
      io.in(previous.socketId).socketsLeave(room(channelId));
      const ids = session.clients.get(previous.socketId);
      session.clients.delete(previous.socketId);
      if (ids?.size) removeAwarenessStates(session.awareness, [...ids], 'replaced');
      if (session.hostId === user.id) session.runner = null; // the new tab starts its own runner
    }
    session.people.set(user.id, { userId: user.id, socketId: socket.id, joinedAt: previous?.joinedAt ?? now() });
    socket.join(room(channelId));
    if (started) {
      insertMessage({
        channelId,
        userId: user.id,
        body: `${user.name} started a PairPal session (${LANG_NAME[session.lang]}).`,
        kind: 'system',
        metadata: { pair: 'started', lang: session.lang },
      });
    }
    announce(channelId);
    const clientIds = [...session.awareness.getStates().keys()];
    reply({
      ok: true,
      config,
      state: publicState(session, channelId),
      doc: Y.encodeStateAsUpdate(session.doc),
      awareness: clientIds.length ? encodeAwarenessUpdate(session.awareness, clientIds) : null,
      outputs: session.outputs.map((o) => ({ seq: o.seq, msg: o.msg })),
    });
  });

  socket.on('pair:doc', (payload: { channelId?: string; update?: unknown }) => {
    const session = mine(payload);
    const update = bytes(payload?.update);
    if (!session || !update || update.byteLength > MAX_DOC_UPDATE) return;
    try {
      Y.applyUpdate(session.doc, update, socket.id);
    } catch {
      return;
    }
    if (code(session).length > MAX_DOC_CHARS) {
      // Too long for a shared editor: tell this person, who can undo.
      socket.emit('pair:notice', { channelId: session.channelId, text: 'The code is very long. Shared sessions work best under 200,000 characters.' });
    }
    socket.to(room(session.channelId)).emit('pair:doc', { channelId: session.channelId, update });
  });

  socket.on('pair:awareness', (payload: { channelId?: string; update?: unknown }) => {
    const session = mine(payload);
    const update = bytes(payload?.update);
    if (!session || !update || update.byteLength > 16_000) return;
    const before = new Set(session.awareness.getStates().keys());
    try {
      applyAwarenessUpdate(session.awareness, update, socket.id);
    } catch {
      return;
    }
    // Remember which cursor ids came from this socket.
    const ids = session.clients.get(socket.id) ?? new Set<number>();
    for (const id of session.awareness.getStates().keys()) if (!before.has(id)) ids.add(id);
    session.clients.set(socket.id, ids);
    socket.to(room(session.channelId)).emit('pair:awareness', { channelId: session.channelId, update });
  });

  socket.on('pair:run', (payload: { channelId?: string }, ack?: (value: unknown) => void) => {
    const reply = typeof ack === 'function' ? ack : () => undefined;
    const session = mine(payload);
    if (!session) return reply({ error: 'Join the session first.' });
    const host = hostSocket(session);
    if (!host || !session.runner) return reply({ error: 'The host’s browser is still getting ready to run code.' });
    if (session.runner.error) return reply({ error: String(session.runner.error) });
    if (session.pending.size >= MAX_PENDING_RUNS) return reply({ error: 'Several runs are waiting already. Wait for them, or press Stop.' });
    const text = code(session);
    if (!text.trim()) return reply({ error: 'There’s no code to run yet.' });
    const runId = `r${++session.runSeq}`;
    session.pending.add(runId);
    addOutput(session, { type: 'run', id: runId, by: user.id, lang: session.lang, code: text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text });
    io.to(host).emit('pair:exec', { channelId: session.channelId, runId, code: text, lang: session.lang });
    announce(session.channelId);
    reply({ ok: true, runId });
  });

  socket.on('pair:out', (payload: { channelId?: string; msg?: Record<string, unknown> }) => {
    const session = mine(payload);
    const msg = payload?.msg;
    if (!session || !isHost(session) || !msg || typeof msg !== 'object' || !OUTPUT_TYPES.has(String(msg.type))) return;
    if (JSON.stringify(msg).length > MAX_OUTPUT_MESSAGE) {
      addOutput(session, { type: 'stream', id: msg.id, name: 'stderr', text: 'An output was too large to share.\n' });
      return;
    }
    if (msg.type === 'done') session.pending.delete(String(msg.id));
    addOutput(session, msg);
    if (msg.type === 'done') announce(session.channelId);
  });

  socket.on('pair:runner', (payload: { channelId?: string; info?: Record<string, unknown> | null }) => {
    const session = mine(payload);
    if (!session || !isHost(session)) return;
    const info = payload?.info;
    session.runner = info && typeof info === 'object' ? { version: String(info.version ?? '').slice(0, 80), features: info.features ?? {}, error: info.error ? String(info.error).slice(0, 300) : undefined } : null;
    if (!session.runner) session.pending.clear();
    announce(session.channelId);
  });

  socket.on('pair:input', (payload: { channelId?: string; runId?: string; inputId?: number; text?: string | null }) => {
    const session = mine(payload);
    const host = session && hostSocket(session);
    if (!session || !host || typeof payload.inputId !== 'number') return;
    const text = typeof payload.text === 'string' ? payload.text.slice(0, 10_000) : null;
    // Everyone sees the answer under the question, as in a terminal.
    addOutput(session, { type: 'answer', id: String(payload.runId ?? ''), inputId: payload.inputId, by: user.id, text });
    io.to(host).emit('pair:input', { channelId: session.channelId, inputId: payload.inputId, text });
  });

  socket.on('pair:control', (payload: { channelId?: string; action?: string }) => {
    const session = mine(payload);
    const host = session && hostSocket(session);
    if (!session || !host) return;
    const action = payload?.action;
    if (action === 'stop' || action === 'reset') {
      session.pending.clear();
      addOutput(session, { type: 'note', text: action === 'stop' ? `${user.name} stopped the code.` : `${user.name} cleared the variables.` });
      io.to(host).emit('pair:control', { channelId: session.channelId, action });
      announce(session.channelId);
    } else if (action === 'clear') {
      session.outputs = [];
      session.outputBytes = 0;
      io.to(room(session.channelId)).emit('pair:cleared', { channelId: session.channelId });
    }
  });

  socket.on('pair:lang', (payload: { channelId?: string; lang?: string; sqlEngine?: string }) => {
    const session = mine(payload);
    if (!session) return;
    const lang = LANGS.includes(payload?.lang as PairLang) ? (payload!.lang as PairLang) : session.lang;
    const sqlEngine = ENGINES.includes(payload?.sqlEngine as SqlEngine) ? (payload!.sqlEngine as SqlEngine) : session.sqlEngine;
    if (!(pairConfig().runners as Record<string, string>)[lang]) return;
    if (lang === session.lang && sqlEngine === session.sqlEngine) return;
    session.lang = lang;
    session.sqlEngine = sqlEngine;
    session.runner = null; // the host loads the other runner
    session.pending.clear();
    addOutput(session, { type: 'note', text: `${user.name} switched to ${LANG_NAME[lang]}${lang === 'sql' ? ` (${sqlEngine})` : ''}.` });
    announce(session.channelId);
  });

  socket.on('pair:host', (payload: { channelId?: string; userId?: string }) => {
    const session = mine(payload);
    const target = session?.people.get(String(payload?.userId ?? ''));
    if (!session || !target || target.userId === session.hostId) return;
    // The host can hand over; staff (admins and reviewers) can move it, for a host who walked away.
    const me = getUserById(user.id);
    if (!isHost(session) && me?.role !== 'admin' && !me?.can_review) return;
    const name = getUserById(target.userId)?.name ?? 'Someone';
    setHost(session, target.userId, `Code now runs in ${name}’s browser.`);
  });

  socket.on('pair:leave', (payload: { channelId?: string }) => leave(String(payload?.channelId ?? '')));

  socket.on('disconnect', () => {
    for (const session of [...sessions.values()]) {
      if (session.people.get(user.id)?.socketId === socket.id) leave(session.channelId, 'disconnected');
    }
  });
}

/** For tests. */
export function resetPairSessions(): void {
  for (const s of sessions.values()) {
    s.doc.destroy();
    s.awareness.destroy();
  }
  sessions.clear();
  savedCode.clear();
}
