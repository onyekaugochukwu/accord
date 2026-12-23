import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-study-test-'));
process.env.MAX_UPLOAD_MB = '1';
process.env.MIN_FREE_DISK_MB = '0';

const { default: express } = await import('express');
const { attachAuth, createSession, SESSION_COOKIE } = await import('../src/auth.js');
const { db, defaultSettings } = await import('../src/db.js');
const { filesDir, storedFilePath, sweepStoredFiles } = await import('../src/files.js');
const { eraseAccount } = await import('../src/services/accounts.js');
const { readPack, lessonScreens } = await import('../src/study/pack.js');
const { planSession } = await import('../src/study/plan.js');
const { studyRouter } = await import('../src/study/routes.js');
const { readZip, writeZip } = await import('../src/study/zip.js');
const { now } = await import('../src/util.js');

const cookies: Record<string, string> = {};
for (const [ws, people] of [
  ['school', [['teacher', 'admin', 0], ['mod', 'member', 1], ['ada', 'member', 0], ['ben', 'member', 0], ['cy', 'member', 0]]],
  ['other', [['stranger', 'admin', 0]]],
] as const) {
  db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(
    ws, ws, `CODE-${ws}`, JSON.stringify(defaultSettings), now(),
  );
  for (const [id, role, canReview] of people) {
    db.prepare(
      `INSERT INTO users (id,workspace_id,email,name,password_hash,role,can_review,avatar,created_at) VALUES (?,?,?,?,'*',?,?,'',?)`,
    ).run(id, ws, `${id}@example.com`, id, role, canReview, now());
    cookies[id] = `${SESSION_COOKIE}=${createSession(id).token}`;
  }
}

const app = express();
app.use(express.json());
app.use(attachAuth);
app.use('/api/study', studyRouter);
app.use((error: Error & { status?: number }, _req: unknown, res: any, _next: unknown) => {
  res.status(error.status ?? 500).json({ error: error.message });
});
const server = createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/study`;
after(() => {
  server.closeAllConnections();
  server.close();
});

async function call(user: string, method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(base + path, {
    method,
    headers: { cookie: cookies[user]!, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...((await res.json()) as object) };
}

const lesson = (id: string, minutes: number, requires: string[] = [], extra = {}) => ({
  id, title: `About ${id}`, file: `lessons/${id}.md`, minutes, requires, ...extra,
});
type Files = Record<string, string | Buffer>;
/** A pack with three lessons. Every part of it can be replaced. */
function makePack(lessons = [lesson('mean', 3), lesson('median', 3, ['mean']), lesson('mode', 2)], files: Files = {}, manifest = {}): Files {
  return {
    'pack.json': JSON.stringify({
      format: 1,
      course: { id: 'stats', title: 'Statistics' },
      module: { id: 'module-1', number: 1, title: 'Describing data' },
      lessons,
      ...manifest,
    }),
    ...Object.fromEntries(lessons.map((entry) => [entry.file, `First screen of ${entry.id}\n\n---\n\nSecond screen of ${entry.id}`])),
    ...files,
  };
}
const zipOf = (files: Files) => writeZip(Object.entries(files).map(([name, data]): [string, Buffer] => [name, Buffer.from(data as string)]));
async function upload(files: Files | Buffer, user = 'teacher'): Promise<any> {
  const res = await fetch(`${base}/staff/packs`, {
    method: 'POST',
    headers: { cookie: cookies[user]!, 'content-type': 'application/octet-stream' },
    body: (Buffer.isBuffer(files) ? files : zipOf(files)) as unknown as BodyInit,
  });
  return { status: res.status, ...((await res.json()) as object) };
}
async function publish(files: Files, reallyChanged: string[] = []): Promise<string> {
  const { versionId, problems } = await upload(files);
  assert.ok(versionId, JSON.stringify(problems));
  const result = await call('teacher', 'POST', `/staff/versions/${versionId}/publish`, { reallyChanged });
  assert.equal(result.status, 200, result.error);
  return versionId;
}
const course = async (user: string) => (await call(user, 'GET', '/courses')).courses[0];
const states = async (user: string) =>
  Object.fromEntries((await course(user)).modules[0].lessons.map((entry: any) => [entry.id, entry.state]));
const moduleId = async () => (await call('teacher', 'GET', '/staff/modules')).modules[0].id as string;
const open = async (user: string, id: string) => (await call(user, 'POST', `/modules/${await moduleId()}/lessons/${id}/open`)).lesson;
const finish = async (user: string, id: string) => {
  const { versionId } = await open(user, id);
  assert.equal((await call(user, 'PUT', `/modules/${await moduleId()}/lessons/${id}/progress`, { versionId, step: 1, done: true })).status, 200);
};
const errorsIn = (files: Files) =>
  readPack(new Map(Object.entries(files).map(([name, data]) => [name, Buffer.from(data as string)])))
    .problems.filter((problem) => problem.level === 'error')
    .map((problem) => `${problem.where}: ${problem.message}`)
    .join('\n');

test('zip files survive a round trip, and harmful ones are refused', () => {
  const files = new Map([['a/é.txt', Buffer.from('hello')], ['empty', Buffer.alloc(0)]]);
  assert.deepEqual(readZip(writeZip(files), 100), files);
  assert.throws(() => readZip(Buffer.from('not a zip'), 100), /not a zip/);
  assert.throws(() => readZip(writeZip([['big', Buffer.alloc(101)]]), 100), /too large/);
  assert.throws(() => readZip(writeZip([['../../etc/passwd', Buffer.from('x')]]), 100), /Unsafe/);
  const damaged = writeZip([['a.txt', Buffer.from('hello')]]);
  damaged[36] = damaged[36]! ^ 1;
  assert.throws(() => readZip(damaged, 100), /damaged/);

  // A zip that claims to hold 5 bytes but unpacks to 50,000.
  const bomb = deflateRawSync(Buffer.alloc(50_000));
  const lying = writeZip([['a', bomb]]);
  const central = lying.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  lying.writeUInt16LE(8, central + 10);
  lying.writeUInt32LE(5, central + 24);
  assert.throws(() => readZip(lying, 100), /damaged/);
});

test('a pack with mistakes lists all of them and saves nothing', async () => {
  const broken = makePack(
    [lesson('mean', 3, ['median']), lesson('median', 3, ['ghost']), lesson('mean', 2), lesson('mode', 2, [], { video: 'clips/mode.mp4' })],
    { 'lessons/median.md': 'See ![a chart](chart.png)' },
  );
  const found = errorsIn(broken);
  assert.match(found, /"mean": Two lessons have this ID/);
  assert.match(found, /"mean": It requires "median", which must come earlier/);
  assert.match(found, /"median": It requires "ghost", which is not in this pack/);
  assert.match(found, /"median": The file chart.png is not in the pack/);
  assert.match(found, /"mode": The file clips\/mode.mp4 is not in the pack/);
  const result = await upload(broken);
  assert.equal(result.versionId, null);
  assert.equal(result.problems.filter((problem: any) => problem.level === 'error').length, 5);
  assert.deepEqual((await call('teacher', 'GET', '/staff/modules')).modules, []);

  assert.match(errorsIn({ 'readme.txt': 'x' }), /no pack\.json/);
  assert.match(errorsIn({ 'pack.json': '{' }), /not valid JSON/);
  assert.match(errorsIn(makePack(undefined, {}, { fromat: 1 })), /Unrecognized key/);
  assert.match(errorsIn(makePack(undefined, { 'case.md': 'x' }, { caseStudy: 'case.md' })), /Unrecognized key/, 'assessed work has no place in a pack');
  assert.match(errorsIn(makePack([lesson('Bad ID', 2)])), /lowercase/);
  assert.match(errorsIn(makePack(undefined, { 'lessons/mode.md': '![x](http://evil.test/x.png)' })), /inside the pack/);
  assert.match(errorsIn(makePack([lesson('mode', 2, [], { video: 'lessons/mode.md' })])), /cannot be used here/);
  assert.equal((await upload(Buffer.from('nope'))).status, 400);
});

test('screens split on dashes, but not inside a block', () => {
  assert.deepEqual(lessonScreens('one\n\n---\n\n```\na\n---\nb\n```\n-----\n\n---\nthree'), ['one', '```\na\n---\nb\n```', 'three']);
});

test('a session fills the time, keeps the order, and never goes over', () => {
  const entry = (id: string, minutes: number, requires: string[] = [], state: any = 'new', moduleId = 'm1') => ({
    moduleId, id, minutes, requires, state, finishedBefore: state === 'done' || state === 'updated',
  });
  const ids = (lessons: any[], minutes: number) => planSession(lessons, minutes).lessons.map((item) => item.id).join(' ');
  const all = [entry('a', 3), entry('b', 3, ['a']), entry('c', 4, ['b']), entry('d', 2)];
  assert.equal(ids(all, 5), 'a d', 'fills the gap with something that is ready');
  assert.equal(ids(all, 10), 'a b c');
  assert.equal(ids(all, 2), 'd');
  for (let minutes = 2; minutes < 15; minutes += 1) {
    assert.ok(planSession(all, minutes).lessons.reduce((sum, item) => sum + item.minutes, 0) <= minutes);
  }
  assert.equal(ids([entry('a', 3, [], 'done'), entry('b', 3, ['a'])], 5), 'b');
  assert.equal(ids([entry('a', 3), entry('b', 3, ['a'], 'started')], 6), 'b a', 'unfinished comes first');
  assert.equal(ids([entry('a', 3, [], 'updated'), entry('b', 3, ['a'])], 6), 'a b', 'an updated lesson still unlocks the next');
  assert.deepEqual(planSession([entry('a', 8)], 5), { lessons: [entry('a', 8)], tooLong: true });
  assert.deepEqual(planSession([entry('a', 8, [], 'done')], 5), { lessons: [], tooLong: false });
  assert.equal(ids([entry('a', 3), entry('b', 9, ['a']), entry('x', 2, [], 'new', 'm2')], 5), 'a', 'no jumping to the next module');
  assert.equal(ids([entry('a', 3), entry('x', 2, [], 'new', 'm2')], 5), 'a x');
  // A lesson opened early in a later module waits for its module's turn.
  assert.equal(ids([entry('a', 3), entry('b', 3, ['a']), entry('x', 2, [], 'started', 'm2')], 6), 'a b', 'course order beats an early click');
  assert.equal(ids([entry('a', 3, [], 'done'), entry('x', 2, [], 'new', 'm2'), entry('y', 2, [], 'started', 'm2')], 4), 'y x');
  assert.deepEqual(planSession([entry('a', 9), entry('x', 2, [], 'started', 'm2')], 5).lessons.map((item) => item.id), ['a']);
});


test('only staff see drafts, and only admins publish', async () => {
  const { versionId } = await upload(makePack());
  assert.equal((await upload(makePack(), 'mod')).status, 403);
  assert.equal((await call('ada', 'GET', '/staff/modules')).status, 403);
  assert.equal((await call('mod', 'GET', `/staff/versions/${versionId}`)).version.lessons[0].screens[0], 'First screen of mean');
  assert.equal((await call('mod', 'POST', `/staff/versions/${versionId}/publish`, {})).status, 403);
  assert.equal((await call('stranger', 'GET', `/staff/versions/${versionId}`)).status, 404, 'another school sees nothing');
  assert.equal((await call('stranger', 'POST', `/staff/versions/${versionId}/publish`, {})).status, 404);
  assert.deepEqual((await call('ada', 'GET', '/courses')).courses, []);
  assert.equal((await call('teacher', 'DELETE', `/staff/versions/${versionId}`)).status, 200);
  assert.deepEqual((await call('teacher', 'GET', '/staff/modules')).modules, [], 'an empty module goes with its last draft');
});

test('progress survives a swap: renamed, moved, edited, added and removed lessons', async () => {
  await publish(makePack());
  await finish('ada', 'mean');
  await finish('ada', 'mode');
  assert.deepEqual(await states('ada'), { mean: 'done', median: 'new', mode: 'done' });
  const plan = await call('ada', 'GET', '/courses/stats/session?minutes=5');
  assert.deepEqual(plan.lessons.map((entry: any) => entry.id), ['median']);

  const before = await open('ada', 'median');
  await call('ada', 'PUT', `/modules/${await moduleId()}/lessons/median/progress`, { versionId: before.versionId, step: 1 });

  const next = makePack(
    [lesson('mode', 2), { ...lesson('mean', 3), title: 'Sharing equally' }, lesson('median', 3, ['mean']), lesson('range', 2)],
    { 'lessons/median.md': 'Rewritten', 'lessons/mean.md': 'Rewritten\n\n---\n\nToo' },
  );
  const draft = (await upload(next)).versionId;
  const { changes } = (await call('teacher', 'GET', `/staff/versions/${draft}`)).version;
  const kinds = Object.fromEntries(changes.lessons.map((change: any) => [change.id, change.kind]));
  assert.deepEqual(kinds, { mode: 'moved', mean: 'changed', median: 'changed', range: 'added' });
  assert.deepEqual(changes.lessons.find((change: any) => change.id === 'mean').details, ['text', 'title (was “About mean”)']);
  assert.deepEqual(await states('ada'), { mean: 'done', median: 'started', mode: 'done' }, 'a draft changes nothing');
  await call('teacher', 'POST', `/staff/versions/${draft}/publish`, { reallyChanged: ['mean', 'mode'] });

  assert.deepEqual(await states('ada'), { mode: 'done', mean: 'updated', median: 'started', range: 'new' }, 'only a lesson that changed can count as updated');
  assert.equal((await course('ada')).modules[0].lessons[1].title, 'Sharing equally');
  const reopened = await open('ada', 'median');
  assert.deepEqual([reopened.screens[0], reopened.step], ['First screen of median', 1], 'finishes the version that was open');
  assert.equal((await open('ben', 'median')).screens[0], 'Rewritten', 'everyone else gets the new one');
  await finish('ada', 'mean');
  assert.equal((await states('ada')).mean, 'done', 'reading the update clears the mark');

  await publish(makePack([lesson('mean', 3)]));
  assert.deepEqual(await states('ada'), { mean: 'done' });
  assert.equal((await call('ada', 'POST', `/modules/${await moduleId()}/lessons/mode/open`)).status, 404);
  await publish(makePack());
  assert.equal((await states('ada')).mode, 'done', 'a lesson that comes back is still finished');
});

test('undo goes back step by step, and nobody is told about a change that was taken back', async () => {
  const text = async () => (await open('ben', 'mean')).screens[0];
  await finish('ben', 'mean');
  await publish(makePack(undefined, { 'lessons/mean.md': 'Mistake' }), ['mean']);
  assert.equal((await states('ben')).mean, 'updated');
  assert.equal(await text(), 'Mistake');
  const undone = await call('teacher', 'POST', `/staff/modules/${await moduleId()}/undo`);
  assert.equal(undone.status, 200);
  assert.equal(await text(), 'First screen of mean', 'even someone who had opened the mistake gets the good version');

  const [module] = (await call('teacher', 'GET', '/staff/modules')).modules;
  const latest = module.versions[0];
  assert.equal(latest.state, 'old');
  const old = module.versions.at(-1);
  assert.equal((await call('teacher', 'POST', `/staff/versions/${old.id}/publish`, {})).status, 409, 'going back is done with undo');
  assert.equal((await call('teacher', 'DELETE', `/staff/versions/${old.id}`)).status, 409);
  assert.equal((await call('teacher', 'POST', `/staff/versions/${latest.id}/publish`, {})).status, 200, 'and forward again');
  for (let left = module.versions.length; left > 0; left -= 1) await call('teacher', 'POST', `/staff/modules/${module.id}/undo`);
  assert.deepEqual((await call('ada', 'GET', '/courses')).courses, [], 'offline once there is nothing to go back to');
  assert.equal((await call('teacher', 'POST', `/staff/modules/${module.id}/undo`)).status, 409);
});

test('search holds the live lessons only, and nothing from older versions', async () => {
  const stored = () =>
    (db.prepare("SELECT c.text FROM kb_chunks c JOIN kb_documents d ON d.id=c.document_id WHERE d.source_type='lesson' AND d.workspace_id='school'").all() as { text: string }[])
      .map((row) => row.text).join('\n');
  assert.equal(stored(), '', 'nothing is left from modules that are offline');
  const extra = { 'ref.md': 'Typed-up slide' };
  const parts = { reference: ['ref.md'] };
  await publish(makePack(undefined, { ...extra, 'lessons/mean.md': 'Old words' }, parts));
  assert.match(stored(), /About mean\nOld words/);
  assert.match(stored(), /Typed-up slide/);
  await publish(makePack(undefined, { ...extra, 'lessons/mean.md': 'New words' }, parts));
  assert.match(stored(), /New words/);
  assert.doesNotMatch(stored(), /Old words/);
});

test('practice questions are checked, optional, kept out of search, and only the best score is kept', async () => {
  const question = (id: string, extra = {}) => ({ id, question: 'What is 1 + 1?', answer: '2', wrong: ['1', '3'], why: 'Count it.', lesson: 'mean', ...extra });
  const withQuiz = (questions: unknown) => makePack(undefined, { 'quiz.json': JSON.stringify(questions) }, { quiz: 'quiz.json' });
  const found = errorsIn(withQuiz([question('a', { wrong: ['2'] }), question('a', { lesson: 'ghost' })]));
  assert.match(found, /question 1: Two of the answers are the same/);
  assert.match(found, /question 2: Two questions have the ID "a"/);
  assert.match(found, /question 2: The lesson "ghost" is not in this pack/);
  assert.match(errorsIn(withQuiz([{ ...question('a'), why: undefined }])), /question 1 → why/);

  await publish(withQuiz([question('a'), question('b', { answer: 'Secret answer' })]));
  const before = await states('mod');
  const id = await moduleId();
  assert.equal((await call('mod', 'GET', `/modules/${id}/practice`)).questions.length, 2);
  for (const correct of [1, 2, 0]) assert.equal((await call('mod', 'POST', `/modules/${id}/practice`, { correct })).status, 200);
  assert.equal((await call('mod', 'POST', `/modules/${id}/practice`, { correct: 3 })).status, 400);
  const [module] = (await course('mod')).modules;
  assert.deepEqual([module.questions, module.practice], [2, { best: 2, total: 2 }]);
  assert.deepEqual(await states('mod'), before, 'practice changes no progress');
  assert.equal(db.prepare("SELECT 1 FROM kb_chunks WHERE text LIKE '%Secret answer%'").get(), undefined);
  await publish(makePack());
  assert.equal((await call('mod', 'GET', `/modules/${id}/practice`)).status, 404);
});

test('clips play from the middle, are stored once, and are private to the school', async () => {
  const clip = Buffer.alloc(5000, 7);
  const withClip = (body: string) =>
    makePack([lesson('mean', 3, [], { video: 'clips/mean.mp4', captions: 'clips/mean.vtt' })], {
      'quiz.json': JSON.stringify([{ id: 'a', question: 'Q', answer: '1', wrong: ['2'], why: 'W' }]),
      'clips/mean.mp4': clip, 'clips/mean.vtt': 'WEBVTT', 'images/bars.png': 'png', 'lessons/mean.md': `${body} ![Bars](../images/bars.png)`,
    }, { quiz: 'quiz.json' });
  const draft = (await upload(withClip('One'))).versionId;
  const asset = `/assets/${draft}?path=clips%2Fmean.mp4`;
  const get = (user: string, path: string, headers = {}) => fetch(base + path, { headers: { cookie: cookies[user]!, ...headers } });
  assert.equal((await get('ada', asset)).status, 404, 'not before it is published');
  assert.equal((await get('mod', asset)).status, 200, 'staff can preview it');
  await call('teacher', 'POST', `/staff/versions/${draft}/publish`, {});
  const part = await get('ada', asset, { range: 'bytes=1000-1999' });
  assert.deepEqual([part.status, part.headers.get('content-type'), (await part.arrayBuffer()).byteLength], [206, 'video/mp4', 1000]);
  assert.equal((await get('stranger', asset)).status, 404);
  assert.match((await open('ada', 'mean')).screens[0], /!\[Bars\]\(images\/bars\.png\)/);

  await publish(withClip('Two'));
  const files = db.prepare("SELECT id FROM stored_files WHERE purpose='study'").all() as { id: string }[];
  assert.equal(files.length, 3, 'the same clip is not stored again');
  sweepStoredFiles();
  assert.ok(files.every(({ id }) => existsSync(join(filesDir, storedFilePath(id)))), 'cleaning up keeps files that lessons use');
});

test('a downloaded version uploads again as exactly the same lessons', async () => {
  const [module] = (await call('teacher', 'GET', '/staff/modules')).modules;
  const res = await fetch(`${base}/staff/versions/${module.versions[0].id}/download`, { headers: { cookie: cookies.teacher! } });
  assert.match(res.headers.get('content-disposition')!, /stats-module-1-v\d+\.zip/);
  const again = await upload(Buffer.from(await res.arrayBuffer()));
  const { version } = await call('teacher', 'GET', `/staff/versions/${again.versionId}`);
  assert.deepEqual(version.changes, { lessons: [], other: [] });
});

test('deleting an account deletes its study history', async () => {
  await finish('ben', 'mean');
  eraseAccount('ben', false);
  assert.equal(db.prepare("SELECT 1 FROM study_progress WHERE user_id='ben'").get(), undefined);
});

test('a lesson opened by mistake can be taken out of the plan, but a finished one cannot', async () => {
  await publish(makePack([lesson('mean', 3), lesson('median', 3, ['mean']), lesson('mode', 2)], { 'lessons/median.md': 'Back again' }));
  const id = await moduleId();
  const opened = await open('cy', 'median');
  await call('cy', 'PUT', `/modules/${id}/lessons/median/progress`, { versionId: opened.versionId, step: 1 });
  assert.equal((await states('cy')).median, 'started');
  assert.equal((await call('cy', 'DELETE', `/modules/${id}/lessons/median/progress`)).ok, true);
  assert.equal((await states('cy')).median, 'new');
  await finish('cy', 'mean');
  assert.equal((await call('cy', 'DELETE', `/modules/${id}/lessons/mean/progress`)).ok, false);
  assert.equal((await states('cy')).mean, 'done');
});
