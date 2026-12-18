import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-reminders-'));
const { db, defaultSettings } = await import('../src/db.js');
const { runReminders } = await import('../src/reminders.js');
const { listGaps } = await import('../src/gaps.js');
const { rankSimilar } = await import('../src/similar.js');
const { now } = await import('../src/util.js');

const HOUR = 60 * 60_000;
const ws = 'ws';
const settings = (patch: object) =>
  db.prepare('UPDATE workspaces SET settings=? WHERE id=?').run(JSON.stringify({ ...defaultSettings, ...patch }), ws);
db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(ws, 'School', 'C', '{}', now());
for (const [id, role, review] of [['teacher', 'admin', 0], ['mod', 'member', 1], ['ada', 'member', 0]] as const) {
  db.prepare(
    "INSERT INTO users (id,workspace_id,email,name,password_hash,role,can_review,avatar,created_at) VALUES (?,?,?,?,'*',?,?,'',?)",
  ).run(id, ws, `${id}@example.test`, id, role, review, now());
}
for (const [id, isPrivate] of [['open', 0], ['closed', 1]] as const) {
  db.prepare(
    "INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,is_private,kb_scopes,created_at) VALUES (?,?,?,'channel','',1,?,'[]',?)",
  ).run(id, ws, id, isPrivate, now());
}
const ask = (id: string, userId: string, channelId: string, hoursAgo: number, state = 'open') =>
  db.prepare("INSERT INTO messages (id,channel_id,user_id,body,kind,metadata,created_at,question_state) VALUES (?,?,?,?,'user','{}',?,?)")
    .run(id, channelId, userId, `question ${id}`, now() - hoursAgo * HOUR, state);
const titles = (userId: string) =>
  (db.prepare('SELECT title FROM notifications WHERE user_id=? ORDER BY created_at, rowid').all(userId) as { title: string }[]).map((row) => row.title);

test('reviewers are reminded once, then daily, about questions that wait too long', () => {
  ask('late', 'ada', 'open', 5);
  ask('late-private', 'ada', 'closed', 6);
  ask('fresh', 'ada', 'open', 1);
  ask('done', 'ada', 'open', 9, 'answered');
  ask('staff-post', 'teacher', 'open', 9);
  ask('ancient', 'ada', 'open', 24 * 30);

  settings({ reviewReminderHours: 0 });
  runReminders();
  assert.deepEqual(titles('teacher'), []);

  settings({});
  runReminders();
  runReminders();
  assert.deepEqual(titles('teacher'), ['2 questions have waited more than 4 hours']);
  assert.deepEqual(titles('mod'), ['A question has waited more than 4 hours'], 'not told about a channel they cannot read');
  assert.deepEqual(titles('ada'), []);

  runReminders(now() + 25 * HOUR);
  assert.equal(titles('teacher').at(-1), '3 questions have waited more than 4 hours');
});

test('gaps list what the AI could not answer, and admins hear about them weekly', () => {
  const draft = (id: string, question: string, status: string, text: string) =>
    db.prepare(
      'INSERT INTO ai_drafts (id,workspace_id,channel_id,question_message_id,requested_by,status,draft,question_text,published_message_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).run(id, ws, 'open', question, 'ada', status, text, question, `${id}-answer`, now() - HOUR, now());
  for (const id of ['q-rejected', 'q-failed', 'q-unsourced', 'q-disliked', 'q-good']) ask(id, 'ada', 'open', 1, 'answered');
  draft('d1', 'q-rejected', 'rejected', 'From [S1]');
  draft('d2', 'q-failed', 'failed', '');
  draft('d3', 'q-unsourced', 'approved', 'I am not sure');
  draft('d4', 'q-disliked', 'approved', 'From [S1]');
  draft('d5', 'q-good', 'approved', 'From [S1]');
  db.prepare("INSERT INTO answer_feedback (id,workspace_id,message_id,user_id,helpful,created_at,updated_at) VALUES ('f',?,?,?,0,?,?)").run(ws, 'd4-answer', 'ada', now(), now());
  assert.deepEqual(
    Object.fromEntries(listGaps(ws, 7).map((gap) => [gap.questionMessageId, gap.reason])),
    { 'q-rejected': 'rejected', 'q-failed': 'failed', 'q-unsourced': 'no_source', 'q-disliked': 'not_helpful' },
  );

  settings({ reviewReminderHours: 0 });
  const weekly = () => titles('teacher').filter((title) => /struggled/.test(title));
  db.prepare('UPDATE workspaces SET gaps_reported_at=? WHERE id=?').run(now() - 8 * 24 * HOUR, ws);
  runReminders();
  runReminders();
  assert.deepEqual(weekly(), ['The AI struggled with 4 questions this week']);
  assert.ok(!titles('mod').some((title) => /struggled/.test(title)));
});

test('similar questions match on meaning-carrying words, not on numbers that differ', () => {
  const earlier = ['When is the module 2 deadline?', 'How do I join the Zoom call?', '¿Dónde entrego el informe?', 'متى موعد الامتحان؟'].map((question) => ({ question }));
  const find = (text: string) => rankSimilar(text, earlier).map((item) => item.question);
  assert.deepEqual(find('@tess when is the deadline for module 2'), [earlier[0]!.question]);
  assert.deepEqual(find('when is the module 3 deadline'), []);
  assert.deepEqual(find('when is the'), []);
  assert.deepEqual(find('how do I join zoom calls'), [earlier[1]!.question]);
  assert.deepEqual(find('dónde entrego mi informe'), [earlier[2]!.question]);
  assert.deepEqual(find('موعد الامتحان'), [earlier[3]!.question]);
});
