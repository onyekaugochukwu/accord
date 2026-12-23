import { suggestUsername } from './usernames.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { env } from './env.js';
import { safeJson } from './util.js';

export const db = new DatabaseSync(env.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    invite_code TEXT NOT NULL UNIQUE,
    settings TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member','bot')),
    avatar TEXT NOT NULL DEFAULT '#7c5cff,#4c1d95',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (workspace_id, email)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'channel' CHECK (type IN ('channel','dm')),
    topic TEXT NOT NULL DEFAULT '',
    is_questions INTEGER NOT NULL DEFAULT 0,
    kb_scopes TEXT NOT NULL DEFAULT '[]',
    dm_key TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_public_name
    ON channels(workspace_id, name) WHERE type = 'channel';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_dm_key
    ON channels(workspace_id, dm_key) WHERE type = 'dm';

  CREATE TABLE IF NOT EXISTS channel_members (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at INTEGER NOT NULL DEFAULT 0,
    can_invite INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (channel_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS channel_prefs (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    starred INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    left_at INTEGER,
    PRIMARY KEY (channel_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    thread_parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'user' CHECK (kind IN ('user','ai_answer','system')),
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    edited_at INTEGER,
    deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_parent_id, created_at);

  CREATE TABLE IF NOT EXISTS message_attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT,
    local_only INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS reactions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );

  CREATE TABLE IF NOT EXISTS kb_documents (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'text',
    source_url TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    created_by TEXT,
    created_at INTEGER NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_kb_docs_workspace ON kb_documents(workspace_id, created_at);

  CREATE TABLE IF NOT EXISTS kb_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    text TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '{}',
    embedding BLOB,
    dim INTEGER,
    embedding_model TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(document_id);
  CREATE INDEX IF NOT EXISTS idx_kb_chunks_workspace ON kb_chunks(workspace_id);

  CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
    text,
    content='kb_chunks',
    content_rowid='id',
    tokenize='porter unicode61'
  );

  CREATE TRIGGER IF NOT EXISTS kb_chunks_ai AFTER INSERT ON kb_chunks BEGIN
    INSERT INTO kb_chunks_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS kb_chunks_ad AFTER DELETE ON kb_chunks BEGIN
    INSERT INTO kb_chunks_fts(kb_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER IF NOT EXISTS kb_chunks_au AFTER UPDATE ON kb_chunks BEGIN
    INSERT INTO kb_chunks_fts(kb_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO kb_chunks_fts(rowid, text) VALUES (new.id, new.text);
  END;

  CREATE TABLE IF NOT EXISTS approved_answers (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    question_message_id TEXT NOT NULL,
    question_text TEXT NOT NULL,
    answer_text TEXT NOT NULL,
    answer_message_id TEXT,
    question_embedding BLOB,
    dim INTEGER,
    tags TEXT NOT NULL DEFAULT '[]',
    approved_by TEXT NOT NULL,
    approved_at INTEGER NOT NULL,
    reused_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_approved_answers_ws ON approved_answers(workspace_id, approved_at);

  CREATE TABLE IF NOT EXISTS ai_drafts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    question_message_id TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    target_admin_id TEXT,
    status TEXT NOT NULL DEFAULT 'drafting',
    draft TEXT NOT NULL DEFAULT '',
    citations TEXT NOT NULL DEFAULT '[]',
    provider TEXT,
    model TEXT,
    usage TEXT NOT NULL DEFAULT '{}',
    question_text TEXT NOT NULL,
    question_embedding BLOB,
    dim INTEGER,
    reused_from TEXT,
    error TEXT,
    claimed_by TEXT,
    claimed_at INTEGER,
    published_message_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_drafts_ws_status ON ai_drafts(workspace_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_drafts_question ON ai_drafts(question_message_id);

  CREATE TABLE IF NOT EXISTS ai_usage (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT,
    draft_id TEXT,
    kind TEXT NOT NULL,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ai_usage_ws_time ON ai_usage(workspace_id, created_at);

  CREATE TABLE IF NOT EXISTS smtp_configs (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    host TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 587,
    secure INTEGER NOT NULL DEFAULT 0,
    username TEXT NOT NULL DEFAULT '',
    password_enc TEXT,
    from_name TEXT NOT NULL DEFAULT '',
    from_email TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS channel_groups (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, group_id)
  );

  CREATE TABLE IF NOT EXISTS sso_configs (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0,
    issuer TEXT NOT NULL DEFAULT '',
    client_id TEXT NOT NULL DEFAULT '',
    client_secret_enc TEXT,
    scopes TEXT NOT NULL DEFAULT 'openid email profile',
    allow_create INTEGER NOT NULL DEFAULT 1,
    allowed_domains TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sso_states (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    state_hash TEXT NOT NULL UNIQUE,
    nonce TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_evals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    question TEXT NOT NULL,
    expected_keywords TEXT NOT NULL DEFAULT '[]',
    tags TEXT NOT NULL DEFAULT '[]',
    created_by TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_eval_runs (
    id TEXT PRIMARY KEY,
    eval_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    status TEXT NOT NULL,
    response TEXT NOT NULL DEFAULT '',
    score REAL,
    provider TEXT,
    model TEXT,
    error TEXT,
    citations TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_verifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mfa_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user ON mfa_recovery_codes(user_id);

  CREATE TABLE IF NOT EXISTS pinned_messages (
    message_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    pinned_by TEXT NOT NULL,
    pinned_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scheduled_messages (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    body TEXT NOT NULL,
    scheduled_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    sent_message_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_messages(status, scheduled_at);

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    start_at INTEGER NOT NULL,
    end_at INTEGER,
    location TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_workspace ON events(workspace_id, start_at);

  CREATE TABLE IF NOT EXISTS notification_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email_mentions INTEGER NOT NULL DEFAULT 0,
    email_replies INTEGER NOT NULL DEFAULT 0,
    email_drafts INTEGER NOT NULL DEFAULT 0,
    email_answers INTEGER NOT NULL DEFAULT 0,
    email_announcements INTEGER NOT NULL DEFAULT 0,
    push_mentions INTEGER NOT NULL DEFAULT 0,
    push_replies INTEGER NOT NULL DEFAULT 0,
    push_drafts INTEGER NOT NULL DEFAULT 0,
    push_answers INTEGER NOT NULL DEFAULT 0,
    push_announcements INTEGER NOT NULL DEFAULT 0,
    email_digest INTEGER NOT NULL DEFAULT 0,
    last_digest_at INTEGER,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    UNIQUE (user_id, endpoint)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    actor_id TEXT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    channel_id TEXT,
    message_id TEXT,
    thread_id TEXT,
    read_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

  CREATE TABLE IF NOT EXISTS answer_feedback (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    helpful INTEGER NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (message_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_answer_feedback_message ON answer_feedback(message_id);

  CREATE TABLE IF NOT EXISTS announcement_acks (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    ack_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    actor_id TEXT,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_log(workspace_id, created_at);

  CREATE TABLE IF NOT EXISTS provider_configs (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    provider TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    api_key_enc TEXT,
    extra TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, kind)
  );
`);

function addColumn(table: string, name: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
  if (!columns.some((column) => column.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

const workspaceColumns = db.prepare('PRAGMA table_info(workspaces)').all() as unknown as {
  name: string;
}[];
if (!workspaceColumns.some((column) => column.name === 'disabled_at')) {
  db.exec('ALTER TABLE workspaces ADD COLUMN disabled_at INTEGER');
}

addColumn('users', 'can_review', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
addColumn('users', 'locale', "TEXT NOT NULL DEFAULT 'en'");
addColumn('users', 'totp_secret_enc', 'TEXT');
addColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'deleted_at', 'INTEGER');
addColumn('users', 'username', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(workspace_id, username)');
{
  // Accounts from before usernames existed. Admins choose first, so "@sam" keeps reaching the teacher.
  const unnamed = db
    .prepare(
      `SELECT id, workspace_id, name FROM users
       WHERE username IS NULL AND role != 'bot' AND deleted_at IS NULL
       ORDER BY role='admin' DESC, created_at, id`,
    )
    .all() as { id: string; workspace_id: string; name: string }[];
  const taken = db.prepare('SELECT 1 FROM users WHERE workspace_id=? AND username=?');
  const save = db.prepare('UPDATE users SET username=? WHERE id=?');
  for (const user of unnamed) {
    save.run(suggestUsername(user.name, (username) => Boolean(taken.get(user.workspace_id, username))), user.id);
  }
}
addColumn('sessions', 'id', 'TEXT');
addColumn('sessions', 'user_agent', 'TEXT');
addColumn('sessions', 'ip', 'TEXT');
addColumn('sessions', 'last_seen', 'INTEGER');
db.exec("UPDATE sessions SET id=lower(hex(randomblob(16))) WHERE id IS NULL");
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_id ON sessions(id)');
addColumn('channels', 'is_announcements', 'INTEGER NOT NULL DEFAULT 0');
addColumn('channels', 'is_private', 'INTEGER NOT NULL DEFAULT 0');
addColumn('channels', 'deleted_at', 'INTEGER');
// AI answers in this channel go out without an admin's review (a per-channel choice, off by default).
addColumn('channels', 'ai_auto_publish', 'INTEGER NOT NULL DEFAULT 0');
// A student's private chat with the AI tutor. Staff can read it; it never appears in search for others.
addColumn('channels', 'is_tutor', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS tutor_settings (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    settings TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );
`);
addColumn('channel_members', 'can_invite', 'INTEGER NOT NULL DEFAULT 0');
// Only an invitation opens a private channel. Other rows just remember what someone has read. Rows
// from before this column existed mixed the two, so private channels start with no one invited.
addColumn('channel_members', 'invited', 'INTEGER NOT NULL DEFAULT 0');
addColumn('messages', 'reminded_at', 'INTEGER');
addColumn('workspaces', 'gaps_reported_at', 'INTEGER');
addColumn('message_attachments', 'file_id', 'TEXT');
addColumn('kb_documents', 'file_id', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS stored_files (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    uploader_id TEXT NOT NULL,
    purpose TEXT NOT NULL,
    channel_id TEXT,
    name TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    attached_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_stored_files_uploader ON stored_files(uploader_id);
  CREATE INDEX IF NOT EXISTS idx_attachments_file ON message_attachments(file_id);
  CREATE INDEX IF NOT EXISTS idx_kb_docs_file ON kb_documents(file_id);
`);
// Study (Pacer). Lessons are data: they arrive as course packs and are never part of the source code.
// Everyone sees a module's live version. Older versions stay, so a publish can be undone.
db.exec(`
  CREATE TABLE IF NOT EXISTS study_modules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    course_key TEXT NOT NULL,
    module_key TEXT NOT NULL,
    live_version_id TEXT,
    kb_document_id TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (workspace_id, course_key, module_key)
  );
  CREATE TABLE IF NOT EXISTS study_versions (
    id TEXT PRIMARY KEY,
    module_id TEXT NOT NULL REFERENCES study_modules(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    pack TEXT NOT NULL,
    warnings TEXT NOT NULL DEFAULT '[]',
    created_by TEXT,
    created_at INTEGER NOT NULL,
    published_at INTEGER,
    replaced_version_id TEXT,
    UNIQUE (module_id, number)
  );
  CREATE TABLE IF NOT EXISTS study_assets (
    version_id TEXT NOT NULL REFERENCES study_versions(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    file_id TEXT NOT NULL REFERENCES stored_files(id),
    PRIMARY KEY (version_id, path)
  );
  CREATE INDEX IF NOT EXISTS idx_study_assets_file ON study_assets(file_id);
  -- Lessons that staff marked as really changed, so people who finished them are told.
  CREATE TABLE IF NOT EXISTS study_revisions (
    version_id TEXT NOT NULL REFERENCES study_versions(id) ON DELETE CASCADE,
    module_id TEXT NOT NULL REFERENCES study_modules(id) ON DELETE CASCADE,
    lesson_key TEXT NOT NULL,
    PRIMARY KEY (version_id, lesson_key)
  );
  -- Keyed by the lesson's permanent ID, so renaming, moving or editing a lesson keeps everyone's place.
  CREATE TABLE IF NOT EXISTS study_progress (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    module_id TEXT NOT NULL REFERENCES study_modules(id) ON DELETE CASCADE,
    lesson_key TEXT NOT NULL,
    version_id TEXT NOT NULL REFERENCES study_versions(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('started','done')),
    step INTEGER NOT NULL DEFAULT 0,
    completed_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, module_id, lesson_key)
  );
  -- Practice questions are optional, so results are kept apart from progress and never affect it.
  CREATE TABLE IF NOT EXISTS study_practice (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    module_id TEXT NOT NULL REFERENCES study_modules(id) ON DELETE CASCADE,
    best INTEGER NOT NULL,
    total INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, module_id)
  );
`);
addColumn('messages', 'question_state', 'TEXT');
addColumn('messages', 'anonymous', 'INTEGER NOT NULL DEFAULT 0');
addColumn('ai_drafts', 'prompt_version', 'INTEGER NOT NULL DEFAULT 1');
addColumn('messages', 'question_resolved_at', 'INTEGER');
addColumn('messages', 'question_resolved_by', 'TEXT');
// Retrieval test set: where each question's answer should come from, and the latest check.
addColumn('ai_evals', 'expected_sources', "TEXT NOT NULL DEFAULT '[]'");
addColumn('ai_evals', 'note', "TEXT NOT NULL DEFAULT ''");
addColumn('ai_evals', 'source_message_id', 'TEXT');
addColumn('ai_evals', 'last_retrieval', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS ai_eval_batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  created_by TEXT,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_ai_eval_batches_workspace ON ai_eval_batches(workspace_id, created_at)');
// Web search rules per channel: 'default' follows the workspace, 'off' never searches, 'on' searches
// even when the workspace default is off. Allowed sites narrow the workspace list; 0 = no daily cap.
addColumn('channels', 'web_search', "TEXT NOT NULL DEFAULT 'default'");
addColumn('channels', 'web_domains', "TEXT NOT NULL DEFAULT '[]'");
addColumn('channels', 'web_daily_limit', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS web_search_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT,
  created_at INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_web_search_log ON web_search_log(channel_id, created_at)');
addColumn('kb_documents', 'version', 'INTEGER NOT NULL DEFAULT 1');
addColumn('kb_documents', 'sync_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('kb_documents', 'sync_interval_hours', 'INTEGER NOT NULL DEFAULT 24');
addColumn('kb_documents', 'last_synced_at', 'INTEGER');
addColumn('kb_documents', 'updated_at', 'INTEGER');
db.prepare('UPDATE kb_documents SET updated_at=created_at WHERE updated_at IS NULL').run();

db.prepare('UPDATE channels SET topic=? WHERE topic=?').run(
  'Ask a question here. AI drafts are reviewed by staff before posting.',
  'Ask a question and tag an admin. AI drafts are reviewed before posting.',
);

// Tells the search thread which vectors changed. The notes commit or roll back with the change itself.
// The thread reads every vector when it starts, so notes from before this start are not needed.
db.exec(`
  CREATE TABLE IF NOT EXISTS kb_vector_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, chunk_id INTEGER NOT NULL);
  CREATE TRIGGER IF NOT EXISTS kb_vector_insert AFTER INSERT ON kb_chunks
    WHEN new.embedding IS NOT NULL
    BEGIN INSERT INTO kb_vector_changes (chunk_id) VALUES (new.id); END;
  CREATE TRIGGER IF NOT EXISTS kb_vector_update AFTER UPDATE OF embedding, dim, document_id, workspace_id ON kb_chunks
    BEGIN INSERT INTO kb_vector_changes (chunk_id) VALUES (new.id); END;
  CREATE TRIGGER IF NOT EXISTS kb_vector_delete AFTER DELETE ON kb_chunks
    WHEN old.embedding IS NOT NULL
    BEGIN INSERT INTO kb_vector_changes (chunk_id) VALUES (old.id); END;
  DELETE FROM kb_vector_changes;
`);

db.prepare(
  `UPDATE messages SET question_state = CASE
     WHEN EXISTS (SELECT 1 FROM messages r WHERE r.thread_parent_id=messages.id AND r.deleted_at IS NULL)
       THEN 'answered' ELSE 'open' END
   WHERE thread_parent_id IS NULL AND question_state IS NULL AND deleted_at IS NULL
     AND channel_id IN (SELECT id FROM channels WHERE is_questions=1)`,
).run();

db.prepare(
  `UPDATE messages SET question_state='answered'
   WHERE question_state='open' AND thread_parent_id IS NULL AND deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM messages r WHERE r.thread_parent_id=messages.id AND r.deleted_at IS NULL)`,
).run();

db.prepare(
  `UPDATE ai_drafts SET status='failed', error='Server restarted while drafting', updated_at=?
   WHERE status='drafting' AND updated_at < ?`,
).run(Date.now(), Date.now() - 15 * 60_000);

export interface WorkspaceRow {
  id: string;
  name: string;
  invite_code: string;
  settings: string;
  created_at: number;
  disabled_at: number | null;
}

export interface UserRow {
  id: string;
  workspace_id: string;
  email: string;
  name: string;
  password_hash: string;
  role: 'admin' | 'member' | 'bot';
  can_review: number;
  totp_enabled: number;
  must_change_password: number;
  username: string | null;
  deleted_at: number | null;
  totp_secret_enc: string | null;
  email_verified: number;
  locale: string;
  avatar: string;
  disabled: number;
  created_at: number;
}

export interface ChannelRow {
  id: string;
  ai_auto_publish: number;
  is_tutor: number;
  workspace_id: string;
  name: string;
  type: 'channel' | 'dm';
  topic: string;
  is_questions: number;
  is_announcements: number;
  is_private: number;
  kb_scopes: string;
  web_search: 'default' | 'off' | 'on';
  web_domains: string;
  web_daily_limit: number;
  dm_key: string | null;
  created_by: string | null;
  created_at: number;
  deleted_at: number | null;
}

export interface WorkspaceSettings {
  attribution: 'admin' | 'bot';
  maxQuestionChars: number;
  /** AI triggers per user per window. 0 means unlimited. */
  rateLimitCount: number;
  rateLimitWindowMinutes: number;
  dailyTokenBudget: number;
  dedupeEnabled: boolean;
  dedupeThreshold: number;
  dedupeDays: number;
  claimTimeoutMinutes: number;
  aiPaused: boolean;
  systemPromptExtra: string;
  inviteExpiresAt: number | null;
  allowedEmailDomains: string[];
  redactPii: boolean;
  messageRetentionDays: number;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupRetention: number;
  requireEmailVerification: boolean;
  promptTemplate: string;
  promptVersion: number;
  locale: string;
  theme: 'light' | 'dark' | 'system';
  broadcastMentionPermission: 'admins' | 'moderators' | 'members';
  draftWithoutTag: boolean;
  /** Show matching course passages to members while their question waits for staff. */
  instantPassages: boolean;
  /** 0 turns reminders off. */
  reviewReminderHours: number;
}

export const defaultSettings: WorkspaceSettings = {
  attribution: 'admin',
  maxQuestionChars: 1500,
  rateLimitCount: 5,
  rateLimitWindowMinutes: 15,
  dailyTokenBudget: 200000,
  dedupeEnabled: true,
  dedupeThreshold: 0.92,
  dedupeDays: 7,
  claimTimeoutMinutes: 20,
  aiPaused: false,
  systemPromptExtra: '',
  inviteExpiresAt: null,
  allowedEmailDomains: [],
  redactPii: false,
  messageRetentionDays: 0,
  backupEnabled: true,
  backupIntervalHours: 24,
  backupRetention: 7,
  requireEmailVerification: false,
  promptTemplate: '',
  promptVersion: 1,
  locale: 'en',
  theme: 'system',
  broadcastMentionPermission: 'admins',
  draftWithoutTag: true,
  instantPassages: true,
  reviewReminderHours: 4,
};

const workspaceContext = new AsyncLocalStorage<WorkspaceRow>();

export function getWorkspace(): WorkspaceRow | undefined {
  const scoped = workspaceContext.getStore();
  if (scoped) return scoped;
  return db.prepare('SELECT * FROM workspaces ORDER BY created_at LIMIT 1').get() as
    | WorkspaceRow
    | undefined;
}

export function getWorkspaceById(id: string): WorkspaceRow | undefined {
  return db.prepare('SELECT * FROM workspaces WHERE id=?').get(id) as WorkspaceRow | undefined;
}

export function allWorkspaces(): WorkspaceRow[] {
  return db.prepare('SELECT * FROM workspaces ORDER BY created_at').all() as unknown as WorkspaceRow[];
}

export function runWithWorkspace<T>(workspace: WorkspaceRow, callback: () => T): T {
  return workspaceContext.run(workspace, callback);
}

export function workspaceSettings(workspace: WorkspaceRow): WorkspaceSettings {
  return { ...defaultSettings, ...safeJson<Partial<WorkspaceSettings>>(workspace.settings, {}) };
}

export function saveWorkspaceSettings(workspaceId: string, settings: WorkspaceSettings): void {
  db.prepare('UPDATE workspaces SET settings=? WHERE id=?').run(JSON.stringify(settings), workspaceId);
}

export function getUserById(id: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id=?').get(id) as UserRow | undefined;
}

export function getBotUser(workspaceId: string): UserRow | undefined {
  return db.prepare("SELECT * FROM users WHERE workspace_id=? AND role='bot' LIMIT 1").get(
    workspaceId,
  ) as UserRow | undefined;
}

export function getChannel(id: string): ChannelRow | undefined {
  return db.prepare('SELECT * FROM channels WHERE id=? AND deleted_at IS NULL').get(id) as ChannelRow | undefined;
}
