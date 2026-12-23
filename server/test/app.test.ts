// Drives the real server over HTTP, with a fake mail server and a fake single sign-on provider.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const dataDir = mkdtempSync(join(tmpdir(), 'accord-app-test-'));
const listen = (server: Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
async function freePort(): Promise<number> {
  const probe = createTcpServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
async function until<T>(read: () => Promise<T | undefined | null | false> | T | undefined | null | false): Promise<T> {
  for (const end = Date.now() + 15_000; ; ) {
    const value = await Promise.resolve().then(read).catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const mails: string[] = [];
const mailServer = createTcpServer((socket) => {
  let body: string | null = null;
  let buffer = '';
  socket.on('error', () => undefined);
  socket.write('220 test\r\n');
  socket.on('data', (data) => {
    buffer += data;
    for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (body !== null) {
        if (line === '.') {
          mails.push(body.replace(/=\r\n/g, '').replace(/=3D/g, '='));
          body = null;
          socket.write('250 ok\r\n');
        } else body += `${line}\r\n`;
      } else if (/^DATA/i.test(line)) {
        body = '';
        socket.write('354 go\r\n');
      } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    }
  });
});

const keys = await generateKeyPair('RS256');
let claims: Record<string, unknown> = {};
let nonce = '';
const provider = createServer(async (req, res) => {
  const issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const send = (value: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(value));
  if (req.url === '/.well-known/openid-configuration') {
    return send({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
  }
  if (req.url === '/keys') return send({ keys: [{ ...(await exportJWK(keys.publicKey)), alg: 'RS256' }] });
  const token = await new SignJWT({ ...claims, nonce })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer)
    .setAudience('accord')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keys.privateKey);
  send({ id_token: token });
});

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ACCORD_SECRET: 'test-only-secret', APP_ORIGIN: origin },
});
let log = '';
server.stdout.on('data', (data) => (log += data));
server.stderr.on('data', (data) => (log += data));

async function call(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${origin}/api${path}`, {
    method,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', cookie, connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: (text.startsWith('{') ? JSON.parse(text) : {}) as any,
    cookie: res.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '),
    location: res.headers.get('location') ?? '',
  };
}
const ok = async (...args: Parameters<typeof call>) => {
  const result = await call(...args);
  assert.ok(result.status < 300, `${args[1]} ${args[2]} -> ${result.status} ${JSON.stringify(result.json)}`);
  return result.json;
};

let admin = '';
let invite = '';
let questions = '';
const password = 'a-good-password';
const signUp = async (name: string, email: string) => {
  const result = await call('', 'POST', '/register', { inviteCode: invite, name, email, password });
  assert.equal(result.status, 201, JSON.stringify(result.json));
  return { cookie: result.cookie, id: result.json.user.id as string };
};
const signIn = async (email: string, secret: string) => call('', 'POST', '/login', { email, password: secret });
const channelNames = async (cookie: string) =>
  ((await ok(cookie, 'GET', '/channels')).channels as { name: string }[]).map((channel) => channel.name);
const privateChannel = async (name: string, groupIds: string[] = []) =>
  (await ok(admin, 'POST', '/channels', { name, isPrivate: true, groupIds })).channel.id as string;
const read = async (cookie: string, channelId: string) =>
  (await call(cookie, 'GET', `/channels/${channelId}/messages`)).status;

before(async () => {
  await Promise.all([
    listen(mailServer),
    listen(provider),
    until(async () => (await fetch(`${origin}/api/health`)).ok).catch(() => {
      throw new Error(`The server did not start:\n${log}`);
    }),
  ]);
  const setup = await call('', 'POST', '/setup', { workspaceName: 'School', name: 'Tess Teacher', email: 'tess@example.test', password });
  assert.equal(setup.status, 201);
  admin = setup.cookie;
  invite = setup.json.workspace.inviteCode;
  questions = setup.json.channels.find((channel: { name: string }) => channel.name === 'questions').id;
});

after(async () => {
  const stopped = new Promise((resolve) => server.once('exit', resolve));
  server.kill('SIGKILL');
  await stopped;
  mailServer.close();
  provider.close();
});

test('new accounts cannot open private channels, however they are created', async () => {
  const staff = await privateChannel('staff');
  const group = (await ok(admin, 'POST', '/admin/groups', { name: 'Cohort A' })).group;
  const cohort = await privateChannel('cohort-a', [group.id]);

  const signedUp = await signUp('Ada One', 'ada@example.test');
  await ok(admin, 'POST', '/admin/users', { name: 'Ben Two', email: 'ben@example.test', password });
  const imported = await ok(admin, 'POST', '/admin/users/import', {
    csv: 'name,email,role,groups\nCai Three,cai@example.test,member,Cohort A\nDee Four,dee@example.test,member,Cohort Z\nDee Again,dee@example.test,member,',
  });
  assert.equal(imported.created.length, 2);
  assert.match(imported.errors[0].error, /already exists/);
  assert.match(imported.warnings[0].error, /Cohort Z/);

  const people: Record<string, string> = { ada: signedUp.cookie };
  for (const [name, secret] of [['ben', password], ['cai', imported.created[0].password], ['dee', imported.created[1].password]] as const) {
    const session = await signIn(`${name}@example.test`, secret);
    await ok(session.cookie, 'POST', '/auth/temporary-password', { password: `${password}-${name}` });
    people[name] = session.cookie;
  }
  for (const [name, cookie] of Object.entries(people)) {
    assert.equal(await read(cookie, staff), 403, `${name} opened the staff channel`);
    assert.equal(await read(cookie, cohort), name === 'cai' ? 200 : 403, `${name} and the cohort channel`);
    assert.ok((await channelNames(cookie)).includes('general'));
    assert.ok(!(await channelNames(cookie)).includes('staff'));
  }

  // Reading a channel through a group must not outlive the group membership.
  await ok(people.cai!, 'POST', `/channels/${cohort}/read`);
  await ok(admin, 'PATCH', `/admin/groups/${group.id}`, { name: 'Cohort A', memberIds: [] });
  assert.equal(await read(people.cai!, cohort), 403);
});

test('private channels open by invitation and close again', async () => {
  const eve = await signUp('Eve Five', 'eve@example.test');
  const id = (await ok(admin, 'POST', '/channels', { name: 'was-public' })).channel.id;
  await ok(admin, 'POST', `/channels/${id}/members`, { userIds: [eve.id] });
  assert.equal(await read(eve.cookie, id), 200);
  await ok(eve.cookie, 'POST', `/channels/${id}/read`);
  await ok(admin, 'PATCH', `/channels/${id}`, { isPrivate: true });
  assert.equal(await read(eve.cookie, id), 403, 'making a channel private removes everyone but admins');

  await ok(admin, 'POST', `/channels/${id}/members`, { userIds: [eve.id] });
  assert.equal(await read(eve.cookie, id), 200);
  assert.deepEqual((await ok(admin, 'GET', `/channels/${id}/members`)).members.find((m: { id: string }) => m.id === eve.id).access, 'invited');
  const seenByEve = (await ok(eve.cookie, 'GET', `/channels/${id}/members`)).members;
  assert.ok(seenByEve.some((m: { id: string }) => m.id === eve.id), 'members can see who is in their channel');
  assert.ok(seenByEve.every((m: { access?: string }) => m.access === undefined), 'how each person got access is for admins only');
  assert.equal((await ok(admin, 'DELETE', `/channels/${id}/members/${eve.id}`)).stillHasAccess, false);
  assert.equal(await read(eve.cookie, id), 403);
});

test('a private channel cannot be opened, joined or read from outside by any route', async () => {
  const insider = await signUp('Ina Inside', 'ina@example.test');
  const outsider = await signUp('Oto Outside', 'oto@example.test');
  const id = await privateChannel('exam-board');
  await ok(admin, 'POST', `/channels/${id}/members`, { userIds: [insider.id] });
  const secret = 'Board notes: the resit pass mark is confidential';
  const msg = (await ok(insider.cookie, 'POST', `/channels/${id}/messages`, { body: secret })).message.id as string;
  const upload = await fetch(`${origin}/api/files?channelId=${id}&name=notes.txt&mime=text/plain`, {
    method: 'POST', headers: { cookie: insider.cookie, 'content-type': 'application/octet-stream', connection: 'close' }, body: 'private file',
  });
  const fileId = ((await upload.json()) as { fileId: string }).fileId;
  assert.ok(fileId, 'a member can attach a file');
  const o = outsider.cookie;

  assert.ok(!(await channelNames(o)).includes('exam-board'), 'not in the channel list');
  assert.ok(!((await ok(o, 'GET', '/channels/browse')).channels as { id: string }[]).some((c) => c.id === id), 'not in Browse channels');
  const refused: [string, string, unknown?][] = [
    ['POST', `/channels/${id}/join`],
    ['GET', `/channels/${id}/messages`],
    ['POST', `/channels/${id}/messages`, { body: 'let me in' }],
    ['GET', `/channels/${id}/thread/${msg}`],
    ['GET', `/channels/${id}/pins`],
    ['GET', `/channels/${id}/members`],
    ['POST', `/channels/${id}/members`, { userIds: [outsider.id] }],
    ['POST', `/channels/${id}/read`],
    ['POST', `/channels/${id}/star`],
    ['POST', `/channels/${id}/similar`, { text: 'pass mark' }],
    ['PATCH', `/channels/${id}`, { isPrivate: false }],
    ['PATCH', `/messages/${msg}`, { body: 'changed' }],
    ['DELETE', `/messages/${msg}`],
    ['POST', `/messages/${msg}/reactions`, { emoji: '👍' }],
    ['POST', `/messages/${msg}/pin`],
    ['GET', `/files/${fileId}`],
  ];
  for (const [method, path, body] of refused) {
    const status = (await call(o, method, path, body)).status;
    assert.ok(status === 403 || status === 404, `${method} ${path} let an outsider through (${status})`);
  }
  const found = await ok(o, 'GET', `/search?q=${encodeURIComponent('resit pass mark')}`);
  assert.equal(JSON.stringify(found).includes('confidential'), false, 'search does not show private messages');
  // a member without invite rights cannot add people either
  assert.equal((await call(insider.cookie, 'POST', `/channels/${id}/members`, { userIds: [outsider.id] })).status, 403);
  assert.equal(await read(o, id), 403, 'still locked out');
  // a mention from inside does not reach someone outside
  await ok(insider.cookie, 'POST', `/channels/${id}/messages`, { body: '@oto have a look' });
  const notes = await ok(o, 'GET', '/notifications');
  assert.equal(JSON.stringify(notes).includes('have a look'), false, 'no notification leaks the private message');
  const counts = (await ok(insider.cookie, 'GET', '/channels')).channels.find((c: { id: string }) => c.id === id);
  assert.equal(counts.memberCount, 2, 'the channel shows how many people are in it (the admin and the member)');
});

test('students do not receive other people’s contact or security details', async () => {
  const { cookie } = await signUp('Fay Six', 'fay@example.test');
  for (const users of [(await ok(cookie, 'GET', '/users')).users, (await ok(cookie, 'GET', '/bootstrap')).users]) {
    assert.ok(users.length > 1);
    assert.doesNotMatch(JSON.stringify(users), /@example\.test|totp|mfa|verified/i);
  }
  assert.match(JSON.stringify((await ok(admin, 'GET', '/users')).users), /fay@example\.test/);
});

test('a temporary password must be replaced before anything else opens', async () => {
  await ok(admin, 'POST', '/admin/users', { name: 'Gus Seven', email: 'gus@example.test', password });
  const session = await signIn('gus@example.test', password);
  assert.equal(session.json.user.mustChangePassword, true);
  assert.deepEqual([session.json.channels, session.json.users], [[], []]);
  assert.equal((await call(session.cookie, 'GET', '/channels')).json.code, 'password_change_required');
  assert.equal((await call(session.cookie, 'POST', '/auth/temporary-password', { password })).status, 400);
  await ok(session.cookie, 'POST', '/auth/temporary-password', { password: 'gus-chose-this' });
  assert.ok((await channelNames(session.cookie)).length > 0);
  assert.equal((await signIn('gus@example.test', password)).status, 401);
});

test('a large import does not hold up the server', async () => {
  const csv = `name,email,role,groups\n${Array.from({ length: 40 }, (_, i) => `Pupil ${i},p${i}@example.test,member,`).join('\n')}`;
  let importing = true;
  const done = ok(admin, 'POST', '/admin/users/import', { csv }).finally(() => (importing = false));
  let answered = 0;
  while (importing) {
    await (await fetch(`${origin}/api/health`, { headers: { connection: 'close' } })).text();
    if (importing) answered += 1;
  }
  assert.equal((await done).created.length, 40);
  // When hashing blocked the server, every request waited until the import had finished.
  assert.ok(answered >= 10, `only ${answered} requests were answered during the import`);
});

test('many wrong passwords sent at once are still limited', async () => {
  const results = await Promise.all(Array.from({ length: 30 }, () => signIn('tess@example.test', 'wrong')));
  assert.equal(results.filter((result) => result.status === 401).length, 12);
  assert.equal(results.filter((result) => result.status === 429).length, 18);
});

test('usernames are unique, and a mention reaches exactly one person', async () => {
  const people = [await signUp('Sam One', 'sam1@example.test'), await signUp('Sam Two', 'sam2@example.test'), await signUp('Sam Two', 'sam3@example.test')];
  const asker = await signUp('Hal Eight', 'hal@example.test');
  const username = async (cookie: string) => (await ok(cookie, 'GET', '/bootstrap')).user.username;
  assert.deepEqual(await Promise.all(people.map((person) => username(person.cookie))), ['sam', 'sam.two', 'sam.two2']);

  const general = (await ok(admin, 'GET', '/channels')).channels.find((c: { name: string }) => c.name === 'general').id;
  const mentions = () =>
    Promise.all(
      people.map(async ({ cookie }) =>
        (await ok(cookie, 'GET', '/notifications')).notifications.filter((n: { kind: string }) => n.kind === 'mention').length),
    );
  const say = (body: string) => ok(asker.cookie, 'POST', `/channels/${general}/messages`, { body });
  await say('@Sam can you help?');
  assert.deepEqual(await mentions(), [1, 0, 0]);
  await say('Thanks @sam.two.');
  assert.deepEqual(await mentions(), [1, 1, 0]);
  await say('Hello @Sam One!');
  assert.deepEqual(await mentions(), [2, 1, 0]);

  const join = (name: string) =>
    call('', 'POST', '/register', { inviteCode: invite, name: 'Sam Four', username: name, email: 'sam4@example.test', password });
  const taken = await join('@SAM');
  assert.equal(taken.status, 409);
  assert.match(taken.json.error, /@sam is already taken. @sam\.four is free/);
  for (const bad of ['everyone', 'sam okafor', '.sam', 'a'.repeat(31)]) assert.equal((await join(bad)).status, 400, bad);
  assert.equal((await join('Sammy')).json.user.username, 'sammy');

  const before = (await ok(asker.cookie, 'GET', '/bootstrap')).user;
  assert.equal((await call(asker.cookie, 'PATCH', '/me', { name: 'Changed', username: 'sam' })).status, 409);
  assert.equal((await ok(asker.cookie, 'GET', '/bootstrap')).user.name, before.name, 'nothing is half saved');
  assert.equal((await call(admin, 'PATCH', `/admin/users/${asker.id}`, { username: 'sammy' })).status, 409);
  await ok(admin, 'PATCH', `/admin/users/${asker.id}`, { username: 'Hally' });
  assert.equal(await username(asker.cookie), 'hally');
  assert.equal((await ok(asker.cookie, 'PATCH', '/me', { username: 'hally' })).user.username, 'hally', 'keeping your own is fine');

  // At once, with the same name: each still gets a different username.
  const burst = await Promise.all([1, 2, 3, 4].map((i) => signUp('Zoë Ng', `zoe${i}@example.test`)));
  const names = await Promise.all(burst.map((person) => username(person.cookie)));
  assert.deepEqual(names.sort(), ['zoë', 'zoë.ng', 'zoë.ng2', 'zoë.ng3']);
  assert.equal((await signUp('محمد علي', 'm@example.test').then((person) => username(person.cookie))), 'محمد');
});

test('questions need no tag to get a draft, and failures are shown to staff', async () => {
  const { cookie } = await signUp('Ida Nine', 'ida@example.test');
  const ask = (who: string, body: string) => ok(who, 'POST', `/channels/${questions}/messages`, { body });
  const drafts = async (status: string) => (await ok(admin, 'GET', `/admin/drafts?status=${status}`)).drafts as any[];

  await ask(cookie, 'With no AI set up, is this ignored?');
  assert.equal((await drafts('failed')).length, 0);

  // Nothing listens on this port, so every draft fails.
  await ok(admin, 'PUT', '/admin/providers/chat', { provider: 'custom', baseUrl: `http://127.0.0.1:${await freePort()}/v1`, model: 'm' });
  const failing = (await ask(cookie, 'What happens when the AI is down?')).message.id;
  await ask(cookie, 'And a second time?');
  await until(async () => (await drafts('failed')).length === 2);
  const notices = (await ok(admin, 'GET', '/notifications')).notifications.filter((n: { title: string }) => /could not draft/.test(n.title));
  assert.equal(notices.length, 1, 'one notification, not one per question');
  await ok(admin, 'POST', `/messages/${failing}/resolve`, { resolved: true });
  assert.equal((await drafts('failed')).length, 1, 'a resolved question leaves the list');

  await ok(admin, 'PUT', '/admin/providers/chat', { provider: 'mock', model: 'mock-chat' });
  await ask(cookie, 'When is the deadline?');
  await until(async () => (await drafts('active')).some((draft) => draft.status === 'ready'));
  const count = async () => (await drafts('active')).length;
  const beforePosts = await count();
  await ask(admin, 'Office hours moved to Friday.');
  await ok(admin, 'PATCH', '/admin/settings', { draftWithoutTag: false });
  await ask(cookie, 'Is this one skipped?');
  await ask(cookie, '@Tess Teacher is this one drafted?');
  await until(async () => (await count()) > beforePosts);
  assert.equal(await count(), beforePosts + 1);
  await ok(admin, 'PATCH', '/admin/settings', { draftWithoutTag: true });
});

test('admins can raise the AI rate limit or remove it', async () => {
  for (const rateLimitCount of [500, 0, 5]) {
    const { settings } = await ok(admin, 'PATCH', '/admin/settings', { rateLimitCount });
    assert.equal(settings.rateLimitCount, rateLimitCount);
  }
  assert.equal((await call(admin, 'PATCH', '/admin/settings', { rateLimitCount: -1 })).status, 400);
});

test('a student sees how far a question has come, and is offered the approved answer next time', async () => {
  const group = (await ok(admin, 'POST', '/admin/groups', { name: 'Hidden cohort' })).group;
  const hidden = (await ok(admin, 'POST', '/channels', { name: 'hidden-questions', isPrivate: true, isQuestions: true, groupIds: [group.id] })).channel.id;
  const lee = await signUp('Lee Twelve', 'lee@example.test');
  const stage = async (id: string) =>
    (await ok(lee.cookie, 'GET', `/channels/${questions}/messages`)).messages.find((m: { id: string }) => m.id === id);
  const similar = async (text: string, cookie = lee.cookie, channel = questions) =>
    (await ok(cookie, 'POST', `/channels/${channel}/similar`, { text })).answers as { question: string; answer: string }[];
  const draftFor = (id: string) =>
    until(async () => ((await ok(admin, 'GET', '/admin/drafts?status=active')).drafts as any[]).find((d) => d.questionMessageId === id && d.status === 'ready'));
  const answer = async (id: string, text: string) => {
    const draft = await draftFor(id);
    await ok(admin, 'POST', `/admin/drafts/${draft.id}/claim`);
    await ok(admin, 'POST', `/admin/drafts/${draft.id}/approve`, { text });
  };

  const id = (await ok(lee.cookie, 'POST', `/channels/${questions}/messages`, { body: 'Where do I hand in the chemistry lab report?' })).message.id;
  await draftFor(id);
  assert.equal((await stage(id)).questionStage, 'review');
  assert.doesNotMatch(JSON.stringify(await stage(id)), /Demo draft/);
  await ok(lee.cookie, 'POST', `/channels/${questions}/messages`, { body: 'It is for group 2.', threadParentId: id });
  assert.equal((await stage(id)).questionState, 'open', 'adding to your own question does not answer it');
  await answer(id, 'In the blue box outside room 4.');
  assert.equal((await stage(id)).questionState, 'answered');

  assert.equal((await similar('where can I hand in my lab report'))[0]?.answer, 'In the blue box outside room 4.');
  assert.deepEqual(await similar('what should I bring to the football match'), []);

  const secret = (await ok(admin, 'POST', `/channels/${hidden}/messages`, { body: '@tess what is the safe code for the archive?' })).message.id;
  await answer(secret, 'Ask the office.');
  assert.equal((await similar('what is the safe code for the archive', admin)).length, 1);
  assert.deepEqual(await similar('what is the safe code for the archive'), [], 'private answers stay private');
  assert.equal((await call(lee.cookie, 'POST', `/channels/${hidden}/similar`, { text: 'safe code archive' })).status, 404);

  const anonymous = (await ok(lee.cookie, 'POST', `/channels/${questions}/messages`, { body: 'A shy question', anonymous: true })).message.id;
  const exported = (await ok(admin, 'GET', '/admin/export')).messages.find((m: { id: string }) => m.id === anonymous);
  assert.equal(exported.user_id, null);
});

test('a waiting question shows matching course passages, and nothing meant only for staff', async () => {
  const { cookie } = await signUp('Pia Thirteen', 'pia@example.test');
  const add = (title: string, text: string, tags: string[] = []) => ok(admin, 'POST', '/kb/documents', { title, text, tags, sourceType: 'text' });
  await add('Biology notes', 'Photosynthesis happens in the chloroplast, where light energy becomes sugar.');
  await add('Biology answer key', 'Photosynthesis happens in the chloroplast: full marks, exam answer 4b.', ['Staff only']);
  await add('Module 2 guide', 'The essay deadline for module 2 is 14 March.');
  await add('Module 3 guide', 'The essay deadline for module 3 is 2 May.');
  await add('History', 'The history exam covers the French Revolution.', ['cohort-h']);

  const ask = async (body: string, channel = questions, extra = {}) =>
    (await ok(cookie, 'POST', `/channels/${channel}/messages`, { body, ...extra })).message.id as string;
  const passages = async (id: string, who = cookie, channel = questions) =>
    (await ok(who, 'GET', `/channels/${channel}/passages/${id}`)).passages as { title: string; text: string }[];
  const titles = async (body: string, channel = questions) => (await passages(await ask(body, channel), cookie, channel)).map((p) => p.title);

  // No AI is needed, so passages also appear when it is paused.
  await ok(admin, 'PATCH', '/admin/settings', { aiPaused: true });
  const id = await ask("Hi, I'm struggling to understand how photosynthesis works in the chloroplast, can anyone help?", questions, { anonymous: true });
  const found = await passages(id);
  assert.deepEqual(found.map((p) => p.title), ['Biology notes']);
  assert.match(found[0]!.text, /light energy becomes sugar/);

  assert.deepEqual(await titles('When is the essay deadline for module 3?'), ['Module 3 guide']);
  assert.deepEqual(await titles('When is the chemistry exam?'), [], 'one shared word is not a match');
  assert.deepEqual(await titles('Can anyone help me please?'), []);

  const cohort = (await ok(admin, 'POST', '/channels', { name: 'cohort-h-questions', isQuestions: true, kbScopes: ['cohort-h'] })).channel.id;
  assert.deepEqual(await titles('What does the history exam cover?', cohort), ['History']);
  assert.deepEqual(await titles('How does photosynthesis work in the chloroplast?', cohort), [], 'another cohort’s material');

  const locked = await privateChannel('locked');
  const secret = (await ok(admin, 'POST', `/channels/${locked}/messages`, { body: 'photosynthesis chloroplast' })).message.id;
  assert.equal((await call(cookie, 'GET', `/channels/${locked}/passages/${secret}`)).status, 403);
  assert.equal((await call(cookie, 'GET', `/channels/${questions}/passages/${secret}`)).status, 404);

  await ok(admin, 'PATCH', '/admin/settings', { instantPassages: false });
  assert.deepEqual(await passages(id), [], 'an admin can turn this off');
  await ok(admin, 'PATCH', '/admin/settings', { instantPassages: true, aiPaused: false });
  await ok(admin, 'POST', `/channels/${questions}/messages`, { body: 'In the chloroplast.', threadParentId: id });
  assert.deepEqual(await passages(id), [], 'an answered question needs none');
});

test('an approved answer saved to the knowledge base is not shown as a passage', async () => {
  const { cookie } = await signUp('Quin Fourteen', 'quin@example.test');
  const ask = async (who: string, body: string) => (await ok(who, 'POST', `/channels/${questions}/messages`, { body })).message.id as string;
  const first = await ask(cookie, 'Where is the zoology fieldtrip bus?');
  const draft = await until(async () =>
    ((await ok(admin, 'GET', '/admin/drafts?status=active')).drafts as any[]).find((d) => d.questionMessageId === first && d.status === 'ready'));
  await ok(admin, 'POST', `/admin/drafts/${draft.id}/claim`);
  await ok(admin, 'POST', `/admin/drafts/${draft.id}/approve`, { text: 'The zoology fieldtrip bus is behind the gym.', addToKb: true });
  await until(async () => ((await ok(admin, 'GET', '/kb/documents')).documents as any[]).some((d) => d.sourceType === 'approved_answer'));
  const second = await ask(cookie, 'Which zoology fieldtrip bus do I take?');
  assert.deepEqual((await ok(cookie, 'GET', `/channels/${questions}/passages/${second}`)).passages, []);
});

test('welcome emails carry a working link and no password', async () => {
  await ok(admin, 'PUT', '/admin/email', {
    host: '127.0.0.1', port: (mailServer.address() as AddressInfo).port, secure: false, username: '',
    fromName: 'School', fromEmail: 'school@example.test', enabled: true,
  });
  const secret = 'temporary-secret-1';
  await ok(admin, 'POST', '/admin/users', { name: 'Jo Ten', email: 'jo@example.test', password: secret, sendWelcome: true });
  const mail = await until(() => mails.find((text) => text.includes('jo@example.test')));
  assert.doesNotMatch(mail, new RegExp(secret));
  const token = /reset-password\?token=([\w-]+)/.exec(mail)![1];
  await ok('', 'POST', '/auth/reset-password', { token, password: 'jo-chose-this' });
  const session = await signIn('jo@example.test', 'jo-chose-this');
  assert.equal(session.json.user.mustChangePassword, false);
  assert.equal((await call('', 'POST', '/auth/reset-password', { token, password: 'used-twice-now' })).status, 400);
});

test('deleting an account removes the person and keeps or removes their messages as asked', async () => {
  const general = (await ok(admin, 'GET', '/channels')).channels.find((c: { name: string }) => c.name === 'general').id;
  for (const deleteMessages of [false, true]) {
    const email = `gone${deleteMessages}@example.test`;
    const { cookie, id } = await signUp(`Gone ${deleteMessages}`, email);
    const body = `posted before leaving ${deleteMessages}`;
    await ok(cookie, 'POST', `/channels/${general}/messages`, { body });
    assert.equal((await call(admin, 'DELETE', `/admin/users/${id}`, { confirmName: 'Someone else' })).status, 400);
    await ok(admin, 'DELETE', `/admin/users/${id}`, { confirmName: `Gone ${deleteMessages}`, deleteMessages });
    assert.equal((await call(cookie, 'GET', '/channels')).status, 401);
    const messages = (await ok(admin, 'GET', `/channels/${general}/messages`)).messages as any[];
    const kept = messages.find((message) => message.body === body);
    assert.equal(kept?.author.name, deleteMessages ? undefined : 'Deleted member');
    assert.doesNotMatch(JSON.stringify((await ok(admin, 'GET', '/admin/users')).users), new RegExp(email));
    await signUp('Back Again', email);
  }
  const me = (await ok(admin, 'GET', '/bootstrap')).user;
  assert.equal((await call(admin, 'DELETE', `/admin/users/${me.id}`, { confirmName: me.name })).status, 400);
});

test('single sign-on checks the browser, the email, and the second factor', async () => {
  await ok(admin, 'PUT', '/admin/sso', {
    enabled: true, issuer: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, clientId: 'accord',
    clientSecret: 'secret', scopes: 'openid email profile', allowCreate: true, allowedDomains: ['example.test'],
  });
  const signInWith = async (next: Record<string, unknown>, sendCookie = true) => {
    claims = next;
    const start = await call('', 'GET', '/auth/sso/start');
    const url = new URL(start.location);
    nonce = url.searchParams.get('nonce')!;
    return call(sendCookie ? start.cookie : '', 'GET', `/auth/sso/callback?code=x&state=${url.searchParams.get('state')}`);
  };
  const staff = await privateChannel('staff-sso');
  const created = await signInWith({ email: 'kim@example.test', name: 'Kim Eleven', email_verified: true });
  assert.equal(created.location, '/');
  assert.equal(await read(created.cookie, staff), 403);

  assert.equal((await signInWith({ email: 'tess@example.test', email_verified: false })).status, 403);
  assert.equal((await signInWith({ email: 'tess@example.test' }, false)).status, 400);

  const db = new DatabaseSync(join(dataDir, 'accord.db'));
  db.exec('PRAGMA busy_timeout=5000');
  db.prepare("UPDATE users SET totp_enabled=1 WHERE email='kim@example.test'").run();
  db.close();
  const second = await signInWith({ email: 'kim@example.test', name: 'Kim Eleven' });
  assert.match(second.location, /^\/#mfa=/);
  assert.doesNotMatch(second.cookie, /accord_session=/);
});

test('the retrieval test set checks where answers come from, keeps a history, and takes real questions', async () => {
  const doc = (title: string, chunks: { text: string; page: number }[]) => ok(admin, 'POST', '/kb/documents', { title, sourceType: 'pdf', chunks });
  await doc('9. Hypothesis-testing.pdf', [
    { text: 'A p-value is the probability of seeing results at least this extreme if the null hypothesis is true.', page: 12 },
    { text: 'A type I error rejects a true null hypothesis. A type II error keeps a false one.', page: 64 },
  ]);
  await doc('3. Combinatorics.pdf', [{ text: 'Factorials multiply every whole number down to one: 5! = 120. Combinations count selections.', page: 10 }]);
  const tests = {
    format: 'accord-retrieval-tests@1',
    questions: [
      { question: 'what does a p-value mean', expect: [{ document: ['hypothesis testing'], pages: [10, 18] }], keywords: ['probability'], module: 7, lesson: 'p-value' },
      { question: 'type I vs type II error', expect: [{ document: ['hypothesis testing'], pages: [62, 69] }], note: 'Module 7 · errors' },
      { question: 'how do combinations work', expect: [{ document: ['combinatorics'], pages: [23, 31] }], note: 'Module 3 · combinations' },
      { question: 'how do I make a pivot table', expect: [{ document: ['pivot table'] }], note: 'Module 2 · pivots' },
      { question: 'Type I vs type II error', expect: [{ document: ['hypothesis testing'] }] },
    ],
  };
  const imported = await ok(admin, 'POST', '/admin/evals/import', tests);
  assert.deepEqual([imported.added, imported.skipped], [4, 1], 'a question already in the set is skipped');
  assert.equal(imported.evals.find((e: { question: string }) => e.question === 'what does a p-value mean').note, 'Module 7 · p-value');

  const { summary, history } = await ok(admin, 'POST', '/admin/evals/check', {});
  assert.equal(summary.checked, 4);
  assert.equal(summary.documentAtK, 75, 'three of the four expected documents come up (there is no pivot table document)');
  assert.equal(summary.pageAtK, 50, 'the combinations question finds the right document but not its pages');
  assert.deepEqual(summary.missed.map((m: { question: string }) => m.question), ['how do I make a pivot table']);
  assert.equal(history.length, 1);
  const evals = (await ok(admin, 'GET', '/admin/evals')).evals as any[];
  const combos = evals.find((e) => e.question === 'how do combinations work');
  assert.equal(combos.lastRetrieval.documentRank, 1);
  assert.equal(combos.lastRetrieval.pageRank, null);

  // Checking one question doesn't add to the history (it isn't comparable with a full run).
  await ok(admin, 'POST', '/admin/evals/check', { ids: [combos.id] });
  assert.equal((await ok(admin, 'GET', '/admin/evals/history')).history.length, 1);

  const exported = await ok(admin, 'GET', '/admin/evals/export');
  assert.equal(exported.format, 'accord-retrieval-tests@1');
  assert.deepEqual(exported.questions[0].expect, [{ document: ['hypothesis testing'], pages: [10, 18] }]);

  // A real student question, added from the chat; its expected source is chosen later.
  const { cookie } = await signUp('Val Real', 'val@example.test');
  const asked = (await ok(cookie, 'POST', `/channels/${questions}/messages`, { body: 'is the t test for small samples?' })).message.id;
  assert.equal((await call(cookie, 'POST', '/admin/evals/from-message', { messageId: asked })).status, 403, 'students can’t add to the test set');
  const added = await ok(admin, 'POST', '/admin/evals/from-message', { messageId: asked });
  assert.equal(added.existed, false);
  const fromChat = added.evals.find((e: { id: string }) => e.id === added.id);
  assert.equal(fromChat.note, 'From #questions');
  assert.equal(fromChat.sourceMessageId, asked);
  assert.equal((await ok(admin, 'POST', '/admin/evals/from-message', { messageId: asked })).existed, true);
  await ok(admin, 'PUT', `/admin/evals/${added.id}`, { question: fromChat.question, expectedSources: [{ document: 'hypothesis testing', pages: [32, 53] }], note: 'Module 7 · t-test' });
  assert.equal((await ok(admin, 'GET', '/admin/evals')).evals.find((e: { id: string }) => e.id === added.id).expectedSources[0].document[0], 'hypothesis testing');
});

test('web search follows each channel’s rules: on or off, which sites, and a daily cap', async () => {
  let searches = 0;
  const searx = createServer((_req, res) => {
    searches += 1;
    res.setHeader('content-type', 'application/json').end(
      JSON.stringify({
        results: [
          { title: 'Allowed site', url: 'https://example.org/p-values', content: 'What a p-value is.' },
          { title: 'Other site', url: 'https://elsewhere.test/p', content: 'Something else.' },
        ],
      }),
    );
  });
  const searxPort = await listen(searx);
  try {
    await ok(admin, 'PUT', '/admin/providers/chat', { provider: 'mock', model: 'mock-chat' });
    // A search service that is off by default for the workspace.
    await ok(admin, 'PUT', '/admin/providers/search', { provider: 'searxng', baseUrl: `http://127.0.0.1:${searxPort}`, extra: { enabled: false } });
    const { cookie } = await signUp('Wes Web', 'wes@example.test');
    const askAndWait = async (body: string) => {
      await ok(cookie, 'POST', `/channels/${questions}/messages`, { body });
      return until(async () =>
        ((await ok(admin, 'GET', '/admin/drafts?status=active')).drafts as any[]).find((d) => d.questionText === body && d.status === 'ready'),
      );
    };
    await askAndWait('what is a p-value, with no web search?');
    assert.equal(searches, 0, 'the workspace default is off');

    const patched = await ok(admin, 'PATCH', `/channels/${questions}`, { webSearch: 'on', webDomains: ['https://www.example.org/anything', 'not a site'], webDailyLimit: 1 });
    assert.deepEqual([patched.channel.webSearch, patched.channel.webDomains, patched.channel.webDailyLimit], ['on', ['example.org'], 1]);
    const draft = await askAndWait('what is a p-value, from the web?');
    assert.equal(searches, 1, 'the channel turns it on');
    const web = draft.citations.filter((c: { kind: string }) => c.kind === 'web');
    assert.deepEqual(web.map((c: { url: string }) => c.url), ['https://example.org/p-values'], 'only the channel’s sites are used');

    await askAndWait('and once more, past the daily cap?');
    assert.equal(searches, 1, 'past the cap, answers use the course material only');

    await ok(admin, 'PATCH', `/channels/${questions}`, { webSearch: 'off', webDailyLimit: 0 });
    await askAndWait('off again?');
    assert.equal(searches, 1);
    await ok(admin, 'PATCH', `/channels/${questions}`, { webSearch: 'default', webDomains: [] });
  } finally {
    searx.close();
  }
});
