// Runs real rclone with encryption, using a local folder in place of Google Drive or OneDrive.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { promisify } from 'node:util';

const root = mkdtempSync(join(tmpdir(), 'accord-offsite-test-'));
const drive = join(root, 'drive');
const conf = join(root, 'rclone.conf');
mkdirSync(drive);
writeFileSync(conf, '[school]\ntype = local\n');
Object.assign(process.env, {
  DATA_DIR: join(root, 'data'), RCLONE_CONFIG: conf, OFFSITE_REMOTE: `school:${drive}/AccordBackup`,
  OFFSITE_KEY: 'test-key-that-is-long-enough', MIN_FREE_DISK_MB: '0',
});
delete process.env.ACCORD_SECRET;
const bin = process.env.RCLONE_BIN || 'rclone';
const skip = spawnSync(bin, ['version']).status === 0 ? false : 'rclone is not installed';

const { db, defaultSettings } = await import('../src/db.js');
const { filesDir, storedFilePath, storeFile, markFileAttached, sweepStoredFiles } = await import('../src/files.js');
const { offsiteDue, offsiteStatus, runOffsiteBackup } = await import('../src/offsite.js');
const { env } = await import('../src/env.js');
const { now } = await import('../src/util.js');

const ws = '11111111-1111-4111-8111-111111111111';
const channel = '22222222-2222-4222-8222-222222222222';
const walk = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
    : [];
const addFile = async (text: string) => {
  const file = await storeFile({
    workspaceId: ws, uploaderId: 'ada', purpose: 'attachment', channelId: channel,
    name: `${text}.txt`, mime: 'text/plain', declaredSize: text.length, source: Readable.from([Buffer.from(text)]),
  });
  db.prepare("INSERT INTO messages (id,channel_id,user_id,body,kind,metadata,created_at) VALUES (?,?,'ada',?,'user','{}',?)")
    .run(file.id, channel, text, now());
  db.prepare("INSERT INTO message_attachments (id,message_id,name,local_only,file_id) VALUES (?,?,'f',0,?)").run(file.id, file.id, file.id);
  markFileAttached(file.id);
  return file.id;
};
const restore = async (dataDir: string, args: string[], extra: Record<string, string> = {}) =>
  promisify(execFile)(process.execPath, ['--no-warnings', '--import', 'tsx', 'src/offsite-restore.ts', ...args], {
    env: { ...process.env, DATA_DIR: dataDir, ...extra },
  });
const messagesIn = (dataDir: string) => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const copy = new DatabaseSync(join(dataDir, 'accord.db'), { readOnly: true });
  const rows = copy.prepare('SELECT body FROM messages WHERE deleted_at IS NULL ORDER BY body').all() as { body: string }[];
  copy.close();
  return rows.map((row) => row.body);
};
const waitForNewSecond = async () => {
  const second = Math.floor(Date.now() / 1000);
  while (Math.floor(Date.now() / 1000) === second) await new Promise((r) => setTimeout(r, 20));
};

test('the nightly time is respected, missed nights are caught up, and failures retry hourly', () => {
  const at = (iso: string) => Date.parse(iso);
  const state = (lastSuccess: string | null, failedAt?: string) => ({
    lastSuccessAt: lastSuccess ? at(lastSuccess) : null,
    lastAttemptAt: failedAt ? at(failedAt) : null,
    lastError: failedAt ? 'no network' : null,
  });
  assert.equal(env.offsite.hourUtc, 2);
  assert.equal(offsiteDue(state(null), at('2026-01-10T12:00:00Z')), true);
  assert.equal(offsiteDue(state('2026-01-10T02:05:00Z'), at('2026-01-11T01:59:00Z')), false);
  assert.equal(offsiteDue(state('2026-01-10T02:05:00Z'), at('2026-01-11T02:00:00Z')), true);
  assert.equal(offsiteDue(state('2026-01-08T02:05:00Z'), at('2026-01-11T15:00:00Z')), true);
  assert.equal(offsiteDue(state(null, '2026-01-10T12:00:00Z'), at('2026-01-10T12:30:00Z')), false);
  assert.equal(offsiteDue(state(null, '2026-01-10T12:00:00Z'), at('2026-01-10T13:00:00Z')), true);
});

test('backs up encrypted, keeps history, restores any point, and protects against data loss', { skip }, async () => {
  await runOffsiteBackup();
  assert.match(offsiteStatus().lastError ?? '', /no accounts yet/);
  assert.equal(walk(drive).length, 0, 'an empty server must not overwrite a backup');

  db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(ws, 'School', 'C', JSON.stringify(defaultSettings), now());
  for (const [id, role] of [['teacher', 'admin'], ['ada', 'member']]) {
    db.prepare("INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at) VALUES (?,?,?,?,'*',?,'',?)").run(id!, ws, id!, id!, role!, now());
  }
  db.prepare("INSERT INTO channels (id,workspace_id,name,type,topic,kb_scopes,created_at) VALUES (?,?,'general','channel','','[]',?)").run(channel, ws, now());
  const kept = await addFile('kept essay');
  const removed = await addFile('removed essay');
  mkdirSync(join(filesDir, 'incoming'), { recursive: true });
  writeFileSync(join(filesDir, 'incoming', 'half-uploaded'), 'partial');

  await runOffsiteBackup();
  assert.equal(offsiteStatus().lastError, null);
  assert.ok(offsiteStatus().lastSuccessAt);
  assert.equal(walk(drive).length, 4, 'two files, the database, and secret.key');
  for (const path of walk(drive)) {
    assert.doesNotMatch(path.slice(drive.length), new RegExp(`accord\\.db|secret|${kept}`), 'names are encrypted');
    const bytes = readFileSync(path);
    assert.ok(!bytes.includes('essay') && !bytes.includes('SQLite format'), 'contents are encrypted');
  }

  // The next night: one message and its file are deleted, another is added.
  db.prepare('UPDATE messages SET deleted_at=? WHERE id=?').run(now(), removed);
  sweepStoredFiles();
  await addFile('new essay');
  await waitForNewSecond();
  await runOffsiteBackup();
  assert.equal(offsiteStatus().lastError, null);

  const listed = (await restore(join(root, 'list'), [])).stdout;
  const older = /(\d{4}-\S+Z)\s+taken/.exec(listed)?.[1];
  assert.match(listed, /latest\s+taken/);
  assert.ok(older, listed);

  const fresh = join(root, 'fresh');
  const result = await restore(fresh, ['--yes']);
  assert.match(result.stdout, /with 2 files/);
  assert.deepEqual(messagesIn(fresh), ['kept essay', 'new essay']);
  assert.equal(readFileSync(join(fresh, 'files', storedFilePath(kept)), 'utf8'), 'kept essay');
  assert.equal(readFileSync(join(fresh, 'secret.key'), 'utf8'), readFileSync(join(env.dataDir, 'secret.key'), 'utf8'));

  // Going back a night brings the deleted file back and keeps the database it replaces.
  await restore(fresh, ['--at', older!, '--yes']);
  assert.deepEqual(messagesIn(fresh), ['kept essay', 'removed essay']);
  assert.equal(readFileSync(join(fresh, 'files', storedFilePath(removed)), 'utf8'), 'removed essay');
  assert.ok(readdirSync(fresh).some((name) => name.startsWith('accord.db.before-restore-')));

  await assert.rejects(restore(join(root, 'wrong'), ['--yes'], { OFFSITE_KEY: 'a-different-but-long-key' }), /No backup was found/);
  assert.ok(!existsSync(join(root, 'wrong', 'accord.db')));

  // Losing files on the server must not remove the off-site copies, and admins hear about it once.
  const before = walk(drive).length;
  renameSync(join(filesDir, storedFilePath(kept)), join(root, 'lost'));
  await waitForNewSecond();
  await runOffsiteBackup();
  assert.match(offsiteStatus().warning ?? '', /1 stored file is missing/);
  assert.ok(walk(drive).length >= before);
  const afterLoss = join(root, 'after-loss');
  await restore(afterLoss, ['--yes']);
  assert.equal(readFileSync(join(afterLoss, 'files', storedFilePath(kept)), 'utf8'), 'kept essay');
  renameSync(join(root, 'lost'), join(filesDir, storedFilePath(kept)));

  // History past its limit is removed; the current backup stays.
  env.offsite.historyDays = -1;
  await waitForNewSecond();
  await runOffsiteBackup();
  assert.equal(offsiteStatus().warning, null);
  assert.equal((await restore(join(root, 'list2'), [])).stdout.match(/ taken /g)?.length, 1);
  env.offsite.historyDays = 30;
});

test('a failed backup is shown and each admin is warned once a day', { skip }, async () => {
  db.prepare('DELETE FROM notifications').run();
  const saved = join(root, 'saved.conf');
  cpSync(conf, saved);
  writeFileSync(conf, '');
  const succeeded = offsiteStatus().lastSuccessAt;
  await runOffsiteBackup();
  await runOffsiteBackup();
  assert.ok(offsiteStatus().lastError);
  assert.equal(offsiteStatus().lastSuccessAt, succeeded);
  const rows = db.prepare("SELECT user_id FROM notifications WHERE kind='backup'").all() as { user_id: string }[];
  assert.deepEqual(rows.map((row) => row.user_id), ['teacher']);
  cpSync(saved, conf);
  await runOffsiteBackup();
  assert.equal(offsiteStatus().lastError, null);
  db.close();
  rmSync(dirname(conf), { recursive: true, force: true });
});
