import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-files-test-'));
process.env.MAX_UPLOAD_MB = '1';
process.env.USER_STORAGE_MB = '2';
process.env.MIN_FREE_DISK_MB = '0';

const { default: express } = await import('express');
const { attachAuth, createSession, SESSION_COOKIE } = await import('../src/auth.js');
const { db, defaultSettings } = await import('../src/db.js');
const { filesDir, storedFilePath, sweepStoredFiles } = await import('../src/files.js');
const { filesRouter } = await import('../src/routes/files.js');
const { kbRouter } = await import('../src/routes/kb.js');
const { messageRouter } = await import('../src/routes/messages.js');
const { insertMessage } = await import('../src/services/messages.js');
const { now } = await import('../src/util.js');

const ws = '11111111-1111-4111-8111-111111111111';
const open = '22222222-2222-4222-8222-222222222222';
const secret = '33333333-3333-4333-8333-333333333333';
db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(
  ws, 'School', 'CODE', JSON.stringify(defaultSettings), now(),
);
const cookies: Record<string, string> = {};
for (const [id, role] of [['teacher', 'admin'], ['ada', 'member'], ['ben', 'member'], ['cy', 'member']]) {
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES (?,?,?,?,'*',?,'',?)`,
  ).run(id!, ws, `${id}@example.com`, id!, role!, now());
  cookies[id!] = `${SESSION_COOKIE}=${createSession(id!).token}`;
}
for (const [id, name, isPrivate] of [[open, 'general', 0], [secret, 'private', 1]] as const) {
  db.prepare(
    `INSERT INTO channels (id,workspace_id,name,type,topic,kb_scopes,is_private,created_at)
     VALUES (?,?,?,'channel','','[]',?,?)`,
  ).run(id, ws, name, isPrivate, now());
}
db.prepare('INSERT INTO channel_members (channel_id,user_id,last_read_at,invited) VALUES (?,?,0,1)').run(secret, 'ada');

const app = express();
app.use(express.json());
app.use(attachAuth);
app.use('/api', filesRouter);
app.use('/api', messageRouter);
app.use('/api/kb', kbRouter);
app.use((error: Error & { status?: number }, _req: unknown, res: any, _next: unknown) => {
  res.status(error.status ?? 500).json({ error: error.message });
});
const server = createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
after(() => {
  server.closeAllConnections();
  server.close();
});

const get = (user: string, path: string, headers = {}) =>
  fetch(base + path, { headers: { cookie: cookies[user]!, ...headers } });
const post = (user: string, path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    headers: { cookie: cookies[user]!, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const upload = (user: string, params: Record<string, string>, body: string | Uint8Array) =>
  fetch(`${base}/files?${new URLSearchParams(params)}`, {
    method: 'POST',
    headers: { cookie: cookies[user]!, 'content-type': 'application/octet-stream' },
    body: body as BodyInit,
  });
const uploadId = async (user: string, channelId: string, body: string | Uint8Array, name = 'notes.txt', mime = 'text/plain') => {
  const res = await upload(user, { channelId, name, mime }, body);
  assert.equal(res.status, 201, await res.clone().text());
  return ((await res.json()) as { fileId: string }).fileId;
};
const send = async (user: string, channelId: string, fileId: string) => {
  const res = await post(user, `/channels/${channelId}/messages`, { attachments: [{ fileId }] });
  assert.equal(res.status, 201, await res.clone().text());
  return ((await res.json()) as { message: { id: string; attachments: { fileId: string }[] } }).message;
};
const onDisk = (id: string) => existsSync(join(filesDir, storedFilePath(id)));

test('a classmate can open an attachment, including part of it, until the message is deleted', async () => {
  const fileId = await uploadId('ada', open, 'osmosis notes', 'résumé "1".txt');
  assert.equal((await get('ben', `/files/${fileId}`)).status, 404, 'not visible before it is posted');
  const message = await send('ada', open, fileId);
  assert.equal(message.attachments[0]?.fileId, fileId);

  const res = await get('ben', `/files/${fileId}`);
  assert.equal(await res.text(), 'osmosis notes');
  assert.match(res.headers.get('content-disposition')!, /^attachment; .*filename\*=UTF-8''r%C3%A9sum%C3%A9%20%221%22\.txt$/);
  const part = await get('ben', `/files/${fileId}`, { range: 'bytes=0-6' });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'osmosis');
  assert.equal((await fetch(`${base}/files/${fileId}`)).status, 401);

  assert.ok(onDisk(fileId));
  await fetch(`${base}/messages/${message.id}`, { method: 'DELETE', headers: { cookie: cookies.ada! } });
  assert.equal((await get('ben', `/files/${fileId}`)).status, 404);
  assert.ok(!onDisk(fileId));
});

test('private channel files stay private and uploads cannot be borrowed or moved', async () => {
  const fileId = await uploadId('ada', secret, 'secret');
  assert.equal((await upload('ben', { channelId: secret, name: 'x' }, 'x')).status, 403);
  assert.equal((await post('ben', `/channels/${open}/messages`, { attachments: [{ fileId }] })).status, 400);
  assert.equal((await post('ada', `/channels/${open}/messages`, { attachments: [{ fileId }] })).status, 400);
  await send('ada', secret, fileId);
  assert.equal((await post('ada', `/channels/${secret}/messages`, { attachments: [{ fileId }] })).status, 400);
  assert.equal((await get('ada', `/files/${fileId}`)).status, 200);
  assert.equal((await get('ben', `/files/${fileId}`)).status, 404);
});

test('only safe types open in the browser', async () => {
  for (const [mime, disposition, type] of [
    ['text/html', /^attachment/, 'application/octet-stream'],
    ['image/svg+xml', /^attachment/, 'application/octet-stream'],
    ['image/png', /^inline/, 'image/png'],
  ] as const) {
    const fileId = await uploadId('ada', open, '<script>1</script>', 'f', mime);
    await send('ada', open, fileId);
    const res = await get('ben', `/files/${fileId}`);
    assert.match(res.headers.get('content-disposition')!, disposition);
    assert.equal(res.headers.get('content-type'), type);
  }
});

test('file size and personal storage limits are enforced and leave nothing behind', async () => {
  const mb = 1024 * 1024;
  assert.equal((await upload('cy', { channelId: open, name: 'big' }, new Uint8Array(mb + 1))).status, 413);
  await uploadId('cy', open, new Uint8Array(mb));
  // Both fit on their own when they start; together they exceed the quota.
  const statuses = (
    await Promise.all([0, 1].map(() => upload('cy', { channelId: open, name: 'b' }, new Uint8Array(mb * 0.75))))
  ).map((res) => res.status);
  assert.deepEqual(statuses.sort(), [201, 413]);
  assert.deepEqual(readdirSync(join(filesDir, 'incoming')), []);
});

test('abandoned uploads are removed after a day, recent ones are kept', async () => {
  const fileId = await uploadId('ben', open, 'draft');
  sweepStoredFiles();
  assert.ok(onDisk(fileId));
  db.prepare('UPDATE stored_files SET created_at=? WHERE id=?').run(now() - 25 * 60 * 60 * 1000, fileId);
  sweepStoredFiles();
  assert.ok(!onDisk(fileId));
});

test('members can open a knowledge-base PDF only after an answer they can read cites it', async () => {
  assert.equal((await upload('ada', { purpose: 'kb', name: 'x.pdf' }, 'x')).status, 403);
  const uploaded = await upload('teacher', { purpose: 'kb', name: 'bio.pdf', mime: 'application/pdf' }, '%PDF-1.4');
  const { fileId } = (await uploaded.json()) as { fileId: string };
  const created = await post('teacher', '/kb/documents', {
    title: 'Biology', sourceType: 'pdf', fileId, chunks: [{ text: 'Osmosis moves water.', page: 42 }],
  });
  assert.equal(created.status, 201, await created.clone().text());
  const { id } = (await created.json()) as { id: string };
  const path = `/documents/${id}/file`;

  assert.equal((await get('teacher', path)).headers.get('content-type'), 'application/pdf');
  assert.equal((await get('ben', path)).status, 404);
  const cite = (channelId: string) =>
    insertMessage({ channelId, userId: 'teacher', body: 'See [S1]', kind: 'ai_answer', metadata: { citations: [{ documentId: id }] } });
  cite(secret);
  assert.equal((await get('ben', path)).status, 404, 'cited only where ben cannot read');
  assert.equal((await get('ada', path)).status, 200);
  cite(open);
  assert.equal((await get('ben', path)).status, 200);

  await fetch(`${base}/kb/documents/${id}`, { method: 'DELETE', headers: { cookie: cookies.teacher! } });
  assert.ok(!onDisk(fileId));
});
