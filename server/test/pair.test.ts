import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import * as Y from 'yjs';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-pair-test-'));
process.env.PAIR_MAX_PEOPLE = '3';
process.env.PAIR_SQL_URL = '';

const { createSession, SESSION_COOKIE } = await import('../src/auth.js');
const { db, defaultSettings } = await import('../src/db.js');
const { initRealtime } = await import('../src/realtime.js');
const { now } = await import('../src/util.js');
const { io: connect } = await import('socket.io-client');

db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run('ws', 'School', 'CODE', JSON.stringify(defaultSettings), now());
const people = ['ana', 'ben', 'cho', 'dee', 'eve'];
const cookies: Record<string, string> = {};
for (const id of people) {
  db.prepare(`INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at) VALUES (?,?,?,?,'*','member','',?)`).run(id, 'ws', `${id}@example.com`, id, now());
  cookies[id] = `${SESSION_COOKIE}=${createSession(id).token}`;
}
db.prepare(`INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,created_at) VALUES ('ch','ws','general','channel','',0,'[]',?)`).run(now());
db.prepare(`INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,dm_key,created_at) VALUES ('dm','ws','dm','dm','',0,'[]','ana:ben',?)`).run(now());
for (const id of ['ana', 'ben']) db.prepare('INSERT INTO channel_members (channel_id,user_id,last_read_at) VALUES (?,?,?)').run('dm', id, now());

const server = createServer();
initRealtime(server);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const sockets: ReturnType<typeof connect>[] = [];
after(() => {
  for (const s of sockets) s.close();
  server.closeAllConnections();
  server.close();
});

type Sock = ReturnType<typeof connect>;
async function person(id: string) {
  const s = connect(url, { path: '/socket.io', extraHeaders: { cookie: cookies[id]! }, transports: ['websocket'] });
  sockets.push(s);
  await new Promise<void>((resolve, reject) => {
    s.on('connect', () => resolve());
    s.on('connect_error', reject);
  });
  return s;
}
const ask = (s: Sock, event: string, payload: unknown) => new Promise<any>((resolve) => s.emit(event, payload, (reply: unknown) => resolve(reply)));
const next = (s: Sock, event: string, match: (p: any) => boolean = () => true) =>
  new Promise<any>((resolve) => {
    const handler = (payload: any) => {
      if (!match(payload)) return;
      s.off(event, handler);
      resolve(payload);
    };
    s.on(event, handler);
  });
const toBytes = (v: any) => (v instanceof Uint8Array ? v : new Uint8Array(v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A participant's copy of the shared document, kept in step through the server. */
function editor(s: Sock, joined: any) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, toBytes(joined.doc));
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') s.emit('pair:doc', { channelId: 'ch', update });
  });
  s.on('pair:doc', (p: any) => Y.applyUpdate(doc, toBytes(p.update), 'remote'));
  return doc.getText('code');
}

test('a session shares one document, sends runs to the host and output to everyone', async () => {
  const [ana, ben, cho, dee, eve] = await Promise.all(people.map(person));
  const announced = next(eve!, 'pair:state', (s) => s.channelId === 'ch' && s.active);
  const first = await ask(ana!, 'pair:join', { channelId: 'ch', lang: 'r' });
  assert.equal(first.ok, true);
  assert.equal(first.state.hostId, 'ana', 'whoever starts the session runs the code');
  assert.equal(first.state.lang, 'r');
  assert.deepEqual(Object.keys(first.config.runners).sort(), ['python', 'r'], 'a language with no runner address is not offered');
  assert.equal((await announced).people.length, 1, 'channel members see the session start');
  assert.match((db.prepare("SELECT body FROM messages WHERE channel_id='ch' ORDER BY created_at DESC LIMIT 1").get() as { body: string }).body, /started a PairPal session \(R\)/);
  assert.equal((await ask(ben!, 'pair:join', { channelId: 'ch', lang: 'sql' })).state.lang, 'r', 'joining keeps the session’s language');

  const anaText = editor(ana!, first);
  const benJoin = await ask(ben!, 'pair:join', { channelId: 'ch' });
  const benText = editor(ben!, benJoin);
  anaText.insert(0, 'x <- 1:10\n');
  await sleep(150);
  assert.equal(benText.toString(), 'x <- 1:10\n', 'typing reaches everyone');
  benText.insert(benText.length, 'mean(x)\n');
  await sleep(150);
  assert.equal(anaText.toString(), 'x <- 1:10\nmean(x)\n');

  // A late joiner gets the document as it is now.
  const choJoin = await ask(cho!, 'pair:join', { channelId: 'ch' });
  assert.equal(editor(cho!, choJoin).toString(), 'x <- 1:10\nmean(x)\n');
  assert.match((await ask(dee!, 'pair:join', { channelId: 'ch' })).error, /full \(3 people\)/);

  // Nothing runs until the host's runner says it's ready.
  assert.match((await ask(ben!, 'pair:run', { channelId: 'ch' })).error, /getting ready/);
  ana!.emit('pair:runner', { channelId: 'ch', info: { version: 'R 4.6.0', features: { input: false } } });
  await next(ben!, 'pair:state', (s) => s.runner?.version === 'R 4.6.0');

  const exec = next(ana!, 'pair:exec');
  const run = await ask(ben!, 'pair:run', { channelId: 'ch' });
  assert.equal(run.ok, true);
  const job = await exec;
  assert.equal(job.code, 'x <- 1:10\nmean(x)\n', 'the host gets the code as it is when Run is pressed');
  assert.equal(job.lang, 'r');

  // Only the host's output is passed on.
  const seenByCho = next(cho!, 'pair:output', (o) => o.msg.type === 'display');
  ben!.emit('pair:out', { channelId: 'ch', msg: { type: 'display', id: job.runId, data: { 'text/plain': 'fake' } } });
  ana!.emit('pair:out', { channelId: 'ch', msg: { type: 'display', id: job.runId, data: { 'text/plain': '[1] 5.5' } } });
  ana!.emit('pair:out', { channelId: 'ch', msg: { type: 'shell', cmd: 'rm -rf /' } });
  assert.equal((await seenByCho).msg.data['text/plain'], '[1] 5.5');
  const done = next(cho!, 'pair:state', (s) => s.running.length === 0);
  ana!.emit('pair:out', { channelId: 'ch', msg: { type: 'done', id: job.runId, ok: true, ms: 12 } });
  await done;

  // Someone answering an input() question: the host gets it, everyone sees it.
  const input = next(ana!, 'pair:input');
  const answer = next(ben!, 'pair:output', (o) => o.msg.type === 'answer');
  cho!.emit('pair:input', { channelId: 'ch', runId: job.runId, inputId: 3, text: 'Ada' });
  assert.deepEqual(await input, { channelId: 'ch', inputId: 3, text: 'Ada' });
  assert.equal((await answer).msg.by, 'cho');

  // Stop goes to the host; Clear empties everyone's output.
  const control = next(ana!, 'pair:control');
  ben!.emit('pair:control', { channelId: 'ch', action: 'stop' });
  assert.equal((await control).action, 'stop');
  const rejoin = await ask(eve!, 'pair:join', { channelId: 'ch' });
  assert.match(rejoin.error, /full/);
  const cleared = next(ben!, 'pair:cleared');
  ana!.emit('pair:control', { channelId: 'ch', action: 'clear' });
  await cleared;

  // Switching language resets the runner, so the host loads the right one.
  const switched = next(cho!, 'pair:state', (s) => s.lang === 'python');
  ben!.emit('pair:lang', { channelId: 'ch', lang: 'python' });
  assert.equal((await switched).runner, null);
  ben!.emit('pair:lang', { channelId: 'ch', lang: 'sql' });
  await sleep(100);
  assert.equal((await ask(cho!, 'pair:list', {})).sessions[0].lang, 'python', 'a language that isn’t set up can’t be chosen');

  // Only the host (or staff) can hand over; when the host leaves, the longest-there person takes over.
  ben!.emit('pair:host', { channelId: 'ch', userId: 'cho' });
  await sleep(100);
  assert.equal((await ask(cho!, 'pair:list', {})).sessions[0].hostId, 'ana');
  const handed = next(cho!, 'pair:state', (s) => s.hostId === 'ben');
  ana!.emit('pair:leave', { channelId: 'ch' });
  await handed;

  // When everyone has left, the session ends with a note, and the code is kept for next time.
  const ended = next(eve!, 'pair:state', (s) => s.channelId === 'ch' && !s.active);
  ben!.emit('pair:leave', { channelId: 'ch' });
  cho!.disconnect();
  await ended;
  const again = await ask(dee!, 'pair:join', { channelId: 'ch', lang: 'python' });
  assert.equal(editor(dee!, again).toString(), 'x <- 1:10\nmean(x)\n', 'starting again picks up the last code');
  dee!.emit('pair:leave', { channelId: 'ch' });
});

test('only people in a conversation can pair in it', async () => {
  const cho = await person('cho');
  assert.match((await ask(cho, 'pair:join', { channelId: 'dm' })).error, /can’t start PairPal/);
  const ana = await person('ana');
  assert.equal((await ask(ana, 'pair:join', { channelId: 'dm' })).ok, true);
  assert.equal((await ask(cho, 'pair:list', {})).sessions.length, 0, 'others don’t see a private session');
  ana.emit('pair:leave', { channelId: 'dm' });
});
