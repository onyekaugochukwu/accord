import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-test-'));

const { hashPassword, verifyPassword, encryptSecret, decryptSecret } = await import('../src/crypto.js');
const { splitText, ftsTerms, hybridSearch } = await import('../src/search.js');
const { KEYWORD_SEARCH_SQL } = await import('../src/search-engine.js');
const { db, defaultSettings, runWithWorkspace } = await import('../src/db.js');
const { insertMessage } = await import('../src/services/messages.js');
const { broadcastMentionScope } = await import('../src/services/mentions.js');
const { canUseBroadcastMentions } = await import('../src/access.js');
const { checkAiAllowance } = await import('../src/limits.js');
const { embedTexts, chatComplete } = await import('../src/ai/providers.js');
const { generateDraft, getDraft } = await import('../src/ai/draft.js');
const { cosineSimilarity, now } = await import('../src/util.js');

const workspaceId = '11111111-1111-4111-8111-111111111111';
const docId = '22222222-2222-4222-8222-222222222222';
const tagDocId = '33333333-3333-4333-8333-333333333333';

db.prepare(
  'INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)',
).run(workspaceId, 'Test Academy', 'TESTCODE', JSON.stringify(defaultSettings), now());

test('secretbox encrypts and decrypts provider keys', () => {
  const sealed = encryptSecret('sk-super-secret');
  assert.notEqual(sealed, 'sk-super-secret');
  assert.equal(decryptSecret(sealed), 'sk-super-secret');
  assert.equal(decryptSecret('garbage'), '');
});

test('password hashing verifies correctly', async () => {
  const hash = await hashPassword('correct horse battery staple');
  assert.ok(await verifyPassword('correct horse battery staple', hash));
  assert.ok(!(await verifyPassword('wrong password', hash)));
});

test('splitText keeps chunks bounded and preserves content', () => {
  const paragraph = 'The module 2 deadline is March 14. '.repeat(120);
  const chunks = splitText(paragraph, 800, 100);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 800));
  assert.ok(chunks.join(' ').includes('March 14'));
});

test('keyword terms remove stopwords and deduplicate', () => {
  const terms = ftsTerms('When is the module 2 deadline and what is the deadline policy?');
  assert.ok(terms.includes('module'));
  assert.ok(terms.includes('deadline'));
  assert.ok(!terms.includes('the'));
  assert.equal(terms.filter((term) => term === 'deadline').length, 1);
});

test('hybrid retrieval uses FTS and respects KB tag scopes', async () => {
  db.prepare(
    `INSERT INTO kb_documents (id,workspace_id,title,source_type,tags,created_at,chunk_count)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(docId, workspaceId, 'Module handbook', 'text', JSON.stringify(['cohort-1']), now(), 1);
  db.prepare(
    `INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim,embedding_model)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    docId,
    workspaceId,
    0,
    'The module 2 deadline is March 14 at 5pm UTC. Late submissions lose ten percent per day.',
    JSON.stringify({ page: 3 }),
    Buffer.from(new Float32Array([1, 0, 0, 0]).buffer),
    4,
    'mock',
  );

  db.prepare(
    `INSERT INTO kb_documents (id,workspace_id,title,source_type,tags,created_at,chunk_count)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(tagDocId, workspaceId, 'Cohort 2 notes', 'text', JSON.stringify(['cohort-2']), now(), 1);
  db.prepare(
    `INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim,embedding_model)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    tagDocId,
    workspaceId,
    0,
    'Cohort 2 has a different deadline and its own late policy.',
    JSON.stringify({}),
    Buffer.from(new Float32Array([0, 1, 0, 0]).buffer),
    4,
    'mock',
  );

  const query = new Float32Array([1, 0, 0, 0]);
  const scoped = await hybridSearch({
    workspaceId,
    question: 'When is the module 2 deadline?',
    scopes: ['cohort-1'],
    queryEmbedding: query,
    topK: 5,
  });
  assert.ok(scoped.length >= 1);
  assert.equal(scoped[0]?.documentId, docId);
  assert.equal(scoped[0]?.meta.page, 3);

  const wrongScope = await hybridSearch({
    workspaceId,
    question: 'When is the module 2 deadline?',
    scopes: ['cohort-9'],
    queryEmbedding: query,
    topK: 5,
  });
  assert.equal(wrongScope.length, 0);
});

test('AI allowance enforces character, rate, and budget limits', () => {
  const workspace = db.prepare('SELECT * FROM workspaces WHERE id=?').get(workspaceId) as {
    id: string;
    name: string;
    invite_code: string;
    settings: string;
    created_at: number;
  };
  const settings = { ...defaultSettings, rateLimitCount: 2, maxQuestionChars: 50, dailyTokenBudget: 1000 };
  const userId = '44444444-4444-4444-8444-444444444444';

  const long = checkAiAllowance(workspace, settings, userId, 'x'.repeat(80));
  assert.equal(long.allowed, false);
  assert.equal(long.reason, 'chars');

  const insertDraft = db.prepare(
    `INSERT INTO ai_drafts (id,workspace_id,channel_id,question_message_id,requested_by,status,
      draft,citations,usage,question_text,created_at,updated_at)
     VALUES (?,?,?,?,?,'ready','','[]','{}',?,?,?)`,
  );
  for (let i = 0; i < 2; i += 1) {
    insertDraft.run(
      `draft-${i}`,
      workspaceId,
      'channel-1',
      `message-${i}`,
      userId,
      'question',
      now(),
      now(),
    );
  }
  const limited = checkAiAllowance(workspace, settings, userId, 'a normal question');
  assert.equal(limited.allowed, false);
  assert.equal(limited.reason, 'rate');
  assert.match(limited.notice || '', /quota reached/i);
  const raised = checkAiAllowance(workspace, { ...settings, rateLimitCount: 3 }, userId, 'a normal question');
  assert.equal(raised.allowed, true);
  const unlimited = checkAiAllowance(workspace, { ...settings, rateLimitCount: 0 }, userId, 'a normal question');
  assert.equal(unlimited.allowed, true);

  db.prepare(
    `INSERT INTO ai_usage (id,workspace_id,user_id,draft_id,kind,tokens_in,tokens_out,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run('usage-1', workspaceId, userId, 'draft-0', 'chat', 900, 200, now());
  const pausedByBudget = checkAiAllowance(
    workspace,
    { ...settings, maxQuestionChars: 10_000 },
    'fresh-user',
    'another question',
  );
  assert.equal(pausedByBudget.allowed, false);
  assert.equal(pausedByBudget.reason, 'budget');
});

test('a threaded reply marks an open question answered', () => {
  const channelId = '44444444-4444-4444-8444-444444444444';
  db.prepare(
    `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,created_at)
     VALUES (?,?,?,'channel','',1,'[]',?)`,
  ).run(channelId, workspaceId, `questions-${Date.now()}`, now());
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES (?,?,?,?,?,'member',?,?)`,
  ).run('test-user', workspaceId, 'test-user@example.com', 'Test User', '*', '#1264a3,#0b4f80', now());
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES ('test-helper',?,'test-helper@example.com','Test Helper','*','member','',?)`,
  ).run(workspaceId, now());
  const workspace = db.prepare('SELECT * FROM workspaces WHERE id=?').get(workspaceId) as {
    id: string;
    name: string;
    invite_code: string;
    settings: string;
    created_at: number;
    disabled_at: number | null;
  };
  runWithWorkspace(workspace, () => {
    const parent = insertMessage({ channelId, userId: 'test-user', body: 'How do I submit?' });
    assert.equal(parent.questionState, 'open');
    insertMessage({
      channelId,
      userId: 'test-helper',
      body: 'Use the portal.',
      threadParentId: parent.id,
    });
    const row = db.prepare('SELECT question_state FROM messages WHERE id=?').get(parent.id) as {
      question_state: string;
    };
    assert.equal(row.question_state, 'answered');
  });
});

test('mock provider produces deterministic embeddings and a draft', async () => {
  const config = {
    workspaceId,
    kind: 'embedding' as const,
    provider: 'mock',
    baseUrl: '',
    model: 'mock-embed-256',
    apiKey: '',
    extra: {},
  };
  const [a, b] = await embedTexts(config, ['module 2 deadline', 'module 2 deadline']);
  assert.equal(a?.length, 256);
  assert.ok(cosineSimilarity(new Float32Array(a!), new Float32Array(b!)) > 0.999);

  const result = await chatComplete(
    { ...config, kind: 'chat', model: 'mock-chat' },
    'You are a test assistant.',
    [{ role: 'user', content: 'When is the deadline?' }],
  );
  assert.match(result.text, /Demo draft/);
  assert.ok(result.tokensIn > 0);
  assert.ok(result.tokensOut > 0);
});


test('broadcast mention detection ignores emails and picks the widest scope', () => {
  assert.equal(broadcastMentionScope('hello @channel'), 'channel');
  assert.equal(broadcastMentionScope('hello @here'), 'here');
  assert.equal(broadcastMentionScope('hello @all'), 'all');
  assert.equal(broadcastMentionScope('hello @everyone'), 'all');
  assert.equal(broadcastMentionScope('hello @channel and @all'), 'all');
  assert.equal(broadcastMentionScope('mail me at foo@channel.com'), null);
});

test('broadcast mention permissions follow workspace settings', () => {
  const admin = { role: 'admin' };
  const moderator = { role: 'member', canReview: true };
  const member = { role: 'member', canReview: false };
  assert.equal(
    canUseBroadcastMentions(admin, { broadcastMentionPermission: 'admins' }),
    true,
  );
  assert.equal(
    canUseBroadcastMentions(moderator, { broadcastMentionPermission: 'admins' }),
    false,
  );
  assert.equal(
    canUseBroadcastMentions(moderator, { broadcastMentionPermission: 'moderators' }),
    true,
  );
  assert.equal(
    canUseBroadcastMentions(member, { broadcastMentionPermission: 'moderators' }),
    false,
  );
  assert.equal(
    canUseBroadcastMentions(member, { broadcastMentionPermission: 'members' }),
    true,
  );
});

test('keyword search starts from the FTS index, not a scan of the workspace chunks', () => {
  const plan = db
    .prepare(`EXPLAIN QUERY PLAN ${KEYWORD_SEARCH_SQL}`)
    .all('"deadline"', workspaceId) as unknown as { detail: string }[];
  const reads = plan.map((step) => step.detail).filter((detail) => /^(SCAN|SEARCH)/.test(detail));
  assert.match(reads[0] ?? '', /kb_chunks_fts/);
  assert.match(reads[1] ?? '', /COVERING INDEX idx_kb_chunks_workspace/);
});

test('draft prompts name the asker only when the question is not anonymous', async () => {
  const channelId = '55555555-5555-4555-8555-555555555555';
  const userId = 'named-asker';
  db.prepare(
    `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,created_at)
     VALUES (?,?,'anonymity','channel','',1,'[]',?)`,
  ).run(channelId, workspaceId, now());
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES (?,?,'asker@example.com','Zephyrine Quill','*','member','#1264a3,#0b4f80',?)`,
  ).run(userId, workspaceId, now());
  db.prepare(
    `INSERT INTO provider_configs (workspace_id,kind,provider,model,updated_at)
     VALUES (?,'chat','mock','mock-chat',?)`,
  ).run(workspaceId, now());

  // The mock provider echoes the start of the prompt, so the draft shows what was sent.
  const draftFor = async (anonymous: boolean) => {
    const message = insertMessage({ channelId, userId, body: 'What is osmosis?', anonymous });
    const draftId = `draft-${anonymous}`;
    db.prepare(
      `INSERT INTO ai_drafts
        (id,workspace_id,channel_id,question_message_id,requested_by,status,question_text,created_at,updated_at)
       VALUES (?,?,?,?,?,'drafting','What is osmosis?',?,?)`,
    ).run(draftId, workspaceId, channelId, message.id, userId, now(), now());
    await generateDraft(draftId);
    const draft = getDraft(draftId)!;
    assert.equal(draft.status, 'ready', draft.error ?? undefined);
    return draft.draft;
  };

  const anonymousDraft = await draftFor(true);
  assert.match(anonymousDraft, /What is osmosis\?/);
  assert.doesNotMatch(anonymousDraft, /Zephyrine|Quill/);
  assert.match(await draftFor(false), /Zephyrine Quill/);
});

test('channels that skip review publish AI answers at once, marked unchecked and never reused', async () => {
  const channelId = '66666666-6666-4666-8666-666666666666';
  const userId = 'quick-asker';
  db.prepare(
    `INSERT INTO channels (id,workspace_id,name,type,topic,is_questions,kb_scopes,ai_auto_publish,created_at)
     VALUES (?,?,'quick','channel','',1,'[]',1,?)`,
  ).run(channelId, workspaceId, now());
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES (?,?,'quick@example.com','Quick Asker','*','member','',?)`,
  ).run(userId, workspaceId, now());
  if (!db.prepare("SELECT 1 FROM users WHERE workspace_id=? AND role='bot'").get(workspaceId)) {
    db.prepare(
      `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
       VALUES ('test-bot',?,'bot@example.com','Accord AI','*','bot','',?)`,
    ).run(workspaceId, now());
  }
  const draftFor = async (id: string, open = true) => {
    const message = insertMessage({ channelId, userId, body: 'What is variance?' });
    if (!open) db.prepare("UPDATE messages SET question_state='resolved' WHERE id=?").run(message.id);
    db.prepare(
      `INSERT INTO ai_drafts
        (id,workspace_id,channel_id,question_message_id,requested_by,status,question_text,created_at,updated_at)
       VALUES (?,?,?,?,?,'drafting','What is variance?',?,?)`,
    ).run(id, workspaceId, channelId, message.id, userId, now(), now());
    await generateDraft(id);
    return getDraft(id)!;
  };

  const draft = await draftFor('auto-1');
  assert.equal(draft.status, 'approved', draft.error ?? undefined);
  const answer = db.prepare('SELECT user_id, kind, metadata FROM messages WHERE id=?').get(draft.published_message_id!) as any;
  assert.equal(answer.kind, 'ai_answer');
  assert.equal(JSON.parse(answer.metadata).autoPublished, true);
  assert.equal((db.prepare('SELECT role FROM users WHERE id=?').get(answer.user_id) as any).role, 'bot');
  assert.equal(db.prepare('SELECT 1 FROM approved_answers WHERE question_message_id=?').get(draft.question_message_id), undefined);

  // A question someone already closed is left for review instead.
  assert.equal((await draftFor('auto-2', false)).status, 'ready');

  db.prepare('UPDATE channels SET ai_auto_publish=0 WHERE id=?').run(channelId);
  assert.equal((await draftFor('auto-3')).status, 'ready', 'reviewed again once the setting is off');
});

test('the AI tutor answers privately, keeps to the daily limit, and hands questions to tutors', async () => {
  const { tutorChatFor, answerTutor, askTutor, saveTutorSettings, defaultTutorSettings, tutorStatus } = await import('../src/ai/tutor.js');
  const { approveDraft, claimDraft } = await import('../src/ai/draft.js');
  const { canAccessChannel } = await import('../src/access.js');
  const { getChannel, getUserById } = await import('../src/db.js');
  const studentId = 'tutor-student';
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES (?,?,'ts@example.com','Tolu Student','*','member','',?)`,
  ).run(studentId, workspaceId, now());
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES ('other-student',?,'os@example.com','Other Student','*','member','',?)`,
  ).run(workspaceId, now());
  const student = getUserById(studentId)!;
  saveTutorSettings(workspaceId, { ...defaultTutorSettings, enabled: true, dailyLimit: 2 });

  const chat = tutorChatFor(student);
  assert.equal(tutorChatFor(student).id, chat.id, 'one chat per student');
  assert.equal(canAccessChannel(chat, studentId), true);
  assert.equal(canAccessChannel(chat, 'other-student'), false, 'other students cannot read it');
  db.prepare(
    `INSERT INTO users (id,workspace_id,email,name,password_hash,role,avatar,created_at)
     VALUES ('tutor-admin',?,'ta@example.com','Tess Admin','*','admin','',?)`,
  ).run(workspaceId, now());
  const admin = { id: 'tutor-admin' };
  assert.equal(canAccessChannel(chat, admin.id), true, 'staff can read it');

  const ask = async (body: string) => {
    const question = insertMessage({ channelId: chat.id, userId: studentId, body });
    await answerTutor(getChannel(chat.id)!, question.id, student);
    return db
      .prepare("SELECT id, metadata FROM messages WHERE channel_id=? AND kind='ai_answer' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(chat.id) as { id: string; metadata: string } | undefined;
  };
  const first = await ask('What is a z score?');
  assert.ok(first, 'answered at once');
  const meta = JSON.parse(first!.metadata);
  assert.equal(meta.tutor, true);
  assert.equal(meta.autoPublished, true, 'marked as not checked by a tutor');
  await ask('And a negative one?');
  assert.equal(tutorStatus(student).usedToday, 2);
  const before = (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE channel_id=? AND kind='ai_answer'").get(chat.id) as { n: number }).n;
  await ask('One more?');
  const after = (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE channel_id=? AND kind='ai_answer'").get(chat.id) as { n: number }).n;
  assert.equal(after, before, 'no answer past the daily limit');

  assert.throws(() => askTutor(getUserById('other-student')!, first!.id), /not found/i, 'only the owner can send it to a tutor');
  const sent = askTutor(student, first!.id);
  assert.equal(sent.already, false);
  assert.equal(askTutor(student, first!.id).already, true, 'sent once');
  assert.equal(JSON.parse((db.prepare('SELECT metadata FROM messages WHERE id=?').get(first!.id) as { metadata: string }).metadata).tutorAsked, true);

  {
    claimDraft(sent.draftId, admin.id);
    approveDraft({ draftId: sent.draftId, adminId: admin.id, adminName: 'Tutor', finalText: 'Checked: a z score counts standard deviations from the mean.', addToKb: true });
    const reply = db.prepare("SELECT thread_parent_id, metadata FROM messages WHERE channel_id=? AND body LIKE 'Checked:%'").get(chat.id) as { thread_parent_id: string | null; metadata: string };
    assert.equal(reply.thread_parent_id, null, 'the checked answer sits in the chat itself');
    assert.equal(JSON.parse(reply.metadata).tutorReply, true);
    assert.equal(db.prepare('SELECT 1 FROM approved_answers WHERE channel_id=?').get(chat.id), undefined, 'never put in the shared answer library');
  }
});
