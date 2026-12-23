import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-huddle-test-'));
process.env.HUDDLE_MAX_PEOPLE = '3';
process.env.TURN_URLS = 'turn:turn.example.com:3478';
process.env.TURN_SECRET = 'relay-secret';
process.env.STUN_URLS = '';

const { createSession, SESSION_COOKIE } = await import('../src/auth.js');
const { db, defaultSettings } = await import('../src/db.js');
const { initRealtime } = await import('../src/realtime.js');
const { iceServers } = await import('../src/huddles.js');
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

async function person(id: string) {
  const s = connect(url, { path: '/socket.io', extraHeaders: { cookie: cookies[id]! }, transports: ['websocket'] });
  sockets.push(s);
  await new Promise<void>((resolve, reject) => {
    s.on('connect', () => resolve());
    s.on('connect_error', reject);
  });
  return s;
}
const ask = (s: ReturnType<typeof connect>, event: string, payload: unknown) =>
  new Promise<any>((resolve) => s.emit(event, payload, (reply: unknown) => resolve(reply)));
const next = (s: ReturnType<typeof connect>, event: string, match: (p: any) => boolean = () => true) =>
  new Promise<any>((resolve) => {
    const handler = (payload: any) => {
      if (!match(payload)) return;
      s.off(event, handler);
      resolve(payload);
    };
    s.on(event, handler);
  });

test('relay logins are short-lived and made from the shared secret', () => {
  const [turn] = iceServers('ana');
  assert.deepEqual(turn!.urls, ['turn:turn.example.com:3478']);
  const [expiry, user] = turn!.username!.split(':');
  assert.equal(user, 'ana');
  assert.ok(Number(expiry) > Date.now() / 1000 + 11 * 3600 && Number(expiry) < Date.now() / 1000 + 13 * 3600);
  assert.equal(turn!.credential, createHmac('sha1', 'relay-secret').update(turn!.username!).digest('base64'));
});

test('people join, are introduced, pass signals, hit the size limit, and leave', async () => {
  const [ana, ben, cho, dee, eve] = await Promise.all(people.map(person));
  const announced = next(eve!, 'huddle:state', (s) => s.channelId === 'ch' && s.people.length === 1);
  const first = await ask(ana!, 'huddle:join', { channelId: 'ch' });
  assert.equal(first.ok, true);
  assert.deepEqual(first.peers, [], 'the first person has nobody to call');
  assert.equal((await announced).people[0].userId, 'ana', 'channel members see the huddle start');
  assert.match((db.prepare("SELECT body FROM messages WHERE channel_id='ch' ORDER BY created_at LIMIT 1").get() as { body: string }).body, /started a huddle/);

  const joined = next(ana!, 'huddle:joined');
  const second = await ask(ben!, 'huddle:join', { channelId: 'ch' });
  assert.deepEqual(second.peers, ['ana'], 'a newcomer calls everyone already there');
  assert.equal((await joined).userId, 'ben');

  const signal = next(ana!, 'huddle:signal');
  ben!.emit('huddle:signal', { channelId: 'ch', to: 'ana', data: { description: { type: 'offer', sdp: 'v=0' } } });
  assert.deepEqual(await signal, { channelId: 'ch', from: 'ben', data: { description: { type: 'offer', sdp: 'v=0' } } });

  await ask(cho!, 'huddle:join', { channelId: 'ch' });
  assert.match((await ask(dee!, 'huddle:join', { channelId: 'ch' })).error, /full \(3 people\)/);

  const list = await ask(eve!, 'huddle:list', {});
  assert.equal(list.huddles[0].people.length, 3);

  const left = next(ana!, 'huddle:left');
  cho!.emit('huddle:leave', { channelId: 'ch' });
  assert.equal((await left).userId, 'cho');
  assert.equal((await ask(dee!, 'huddle:join', { channelId: 'ch' })).ok, true, 'a place opened up');
});

test('only people who can see a chat can join its huddle, and the last to leave ends it', async () => {
  const cho = await person('cho');
  assert.match((await ask(cho, 'huddle:join', { channelId: 'dm' })).error, /can’t join/);
  const ana = await person('ana');
  const ben = await person('ben');
  await ask(ana, 'huddle:join', { channelId: 'dm' });
  await ask(ben, 'huddle:join', { channelId: 'dm' });
  db.prepare("UPDATE messages SET created_at=created_at-60000 WHERE channel_id='dm'").run();
  const ended = next(ana, 'huddle:state', (s) => s.channelId === 'dm' && s.people.length === 0);
  ana.emit('huddle:leave', { channelId: 'dm' });
  ben.disconnect();
  await ended;
  const notes = db.prepare("SELECT body FROM messages WHERE channel_id='dm' ORDER BY rowid").all() as { body: string }[];
  assert.ok(notes.some((n) => /started a huddle/.test(n.body)));
});
