import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import type { AuthedRequest } from '../auth.js';
import {
  db,
  getWorkspace,
  getUserById,
  workspaceSettings,
  type WorkspaceSettings,
} from '../db.js';
import { requireAdmin } from '../auth.js';
import { hashPassword, hashPasswords } from '../crypto.js';
import { env } from '../env.js';
import { listGaps } from '../gaps.js';
import { addAccount, canSendWelcome, claimableUsername, emailTaken, eraseAccount, sendWelcomeEmails } from '../services/accounts.js';
import { asyncHandler, param, parse, requireAdminUser } from '../http.js';
import {
  disconnectUserSockets,
  disconnectWorkspaceSockets,
  emitToAdmins,
  emitToWorkspace,
  syncUserAdminRoom,
} from '../realtime.js';
import { workspaceMembers } from '../services/channels.js';
import { HttpError, newId, normalizeTags, now, safeJson } from '../util.js';
import { getProviderConfig, providerSummary, saveProviderConfig, testProvider, type ProviderKind } from '../ai/providers.js';
import {
  approveDraft,
  claimDraft,
  getDraft,
  listDrafts,
  rejectDraft,
  releaseDraft,
  serializeDraft,
} from '../ai/draft.js';
import { tokensUsedToday } from '../limits.js';
import { getSmtpConfig, saveSmtpConfig, sendTestEmail, smtpSummary } from '../email.js';
import { audit } from '../audit.js';
import { resetMfa } from '../mfa.js';
import { backupPath, createBackup, listBackups, pruneBackups, removeBackup } from '../backup.js';
import { sweepStoredFiles } from '../files.js';
import { offsiteStatus, runOffsiteBackup } from '../offsite.js';
import { runRetentionCleanup } from '../retention.js';
import { listEvals, runEval } from '../ai/eval.js';
import { checkAllRetrieval, cleanExpected, retrievalHistory } from '../ai/retrieval-check.js';
import { scheduleBackfill, embeddingStatus } from '../embedding-backfill.js';
import { BUILTIN_MODEL } from '../ai/local-embed.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/users', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({ users: workspaceMembers(workspace.id, true), canEmail: canSendWelcome(workspace.id) });
});

const createUserSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(200),
  role: z.enum(['admin', 'moderator', 'member']).default('member'),
  sendWelcome: z.boolean().default(false),
});

adminRouter.post(
  '/users',
  asyncHandler(async (req, res) => {
    const admin = (req as AuthedRequest).user!;
    const input = parse(createUserSchema, req.body);
    const workspace = getWorkspace()!;
    const passwordHash = await hashPassword(input.password);
    if (emailTaken(workspace.id, input.email)) throw new HttpError(409, 'An account with that email already exists');
    const id = addAccount({
      workspaceId: workspace.id,
      email: input.email,
      name: input.name,
      passwordHash,
      role: input.role,
      locale: workspaceSettings(workspace).locale,
      mustChangePassword: true,
    });
    if (input.sendWelcome && canSendWelcome(workspace.id)) {
      void sendWelcomeEmails({
        workspaceId: workspace.id,
        adminId: admin.id,
        origin: publicOrigin(req),
        people: [{ id, name: input.name, email: input.email.toLowerCase() }],
      });
    }

    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'user.create',
      targetType: 'user',
      targetId: id,
      detail: { role: input.role },
    });
    emitToWorkspace(workspace.id, 'members:update', {});
    res.status(201).json({ user: workspaceMembers(workspace.id, true).find((u) => u.id === id) });
  }),
);

const updateUserSchema = z.object({
  username: z.string().max(60).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  role: z.enum(['admin', 'moderator', 'member']).optional(),
  disabled: z.boolean().optional(),
  newPassword: z.string().min(8).max(200).optional(),
  resetMfa: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
});

function managedUser(workspaceId: string, id: string) {
  const user = getUserById(id);
  if (!user || user.workspace_id !== workspaceId || user.role === 'bot' || user.deleted_at) {
    throw new HttpError(404, 'User not found');
  }
  return user;
}

function publicOrigin(req: AuthedRequest): string {
  return (env.appOrigin || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

adminRouter.post('/users/:id/welcome', (req, res) => {
  const admin = (req as AuthedRequest).user!;
  const target = managedUser(admin.workspaceId, param(req, 'id'));
  if (target.disabled) throw new HttpError(400, 'Enable this account first');
  if (!canSendWelcome(admin.workspaceId)) throw new HttpError(400, 'Set up email under Settings first');
  void sendWelcomeEmails({
    workspaceId: admin.workspaceId,
    adminId: admin.id,
    origin: publicOrigin(req as AuthedRequest),
    people: [{ id: target.id, name: target.name, email: target.email }],
  });
  res.status(202).json({ ok: true });
});

const deleteUserSchema = z.object({
  confirmName: z.string().max(200),
  deleteMessages: z.boolean().default(false),
});

adminRouter.delete('/users/:id', (req, res) => {
  const admin = (req as AuthedRequest).user!;
  const target = managedUser(admin.workspaceId, param(req, 'id'));
  if (target.id === admin.id) throw new HttpError(400, 'You cannot delete your own account');
  const input = parse(deleteUserSchema, req.body);
  if (input.confirmName.trim() !== target.name.trim()) {
    throw new HttpError(400, 'The name does not match, so nothing was deleted');
  }
  eraseAccount(target.id, input.deleteMessages);
  disconnectUserSockets(target.id);
  audit({
    workspaceId: admin.workspaceId,
    actorId: admin.id,
    action: 'user.delete',
    targetType: 'user',
    targetId: target.id,
    detail: { deleteMessages: input.deleteMessages },
  });
  emitToWorkspace(admin.workspaceId, 'members:update', {});
  res.json({ ok: true });
});

adminRouter.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const admin = (req as AuthedRequest).user!;
    const target = managedUser(admin.workspaceId, param(req, 'id'));
    const input = parse(updateUserSchema, req.body);
    const passwordHash = input.newPassword ? await hashPassword(input.newPassword) : '';

    const removingAdmin =
      target.role === 'admin' &&
      ((input.role && input.role !== 'admin') || input.disabled === true);
    if (removingAdmin) {
      const admins = db
        .prepare(
          "SELECT COUNT(*) AS total FROM users WHERE workspace_id=? AND role='admin' AND disabled=0 AND id != ?",
        )
        .get(target.workspace_id, target.id) as { total: number };
      if (Number(admins.total) === 0) throw new HttpError(400, 'At least one admin must remain');
    }
    if (target.id === admin.id && input.role === 'member') {
      throw new HttpError(400, 'You cannot demote yourself');
    }
    if (target.id === admin.id && input.disabled) {
      throw new HttpError(400, 'You cannot disable your own account');
    }

    if (input.username !== undefined) {
      const username = claimableUsername(target.workspace_id, input.username, input.name ?? target.name, target.id);
      db.prepare('UPDATE users SET username=? WHERE id=?').run(username, target.id);
    }
    if (input.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(input.name, target.id);
    if (input.role) {
      const dbRole = input.role === 'admin' ? 'admin' : 'member';
      const canReview = input.role === 'moderator' ? 1 : 0;
      db.prepare('UPDATE users SET role=?, can_review=? WHERE id=?').run(
        dbRole,
        canReview,
        target.id,
      );
    }
    if (input.disabled !== undefined) {
      db.prepare('UPDATE users SET disabled=? WHERE id=?').run(input.disabled ? 1 : 0, target.id);
      if (input.disabled) db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
    }
    if (input.newPassword) {
      // Someone else chose this password, so its owner replaces it at the next sign-in.
      db.prepare('UPDATE users SET password_hash=?, must_change_password=? WHERE id=?').run(
        passwordHash,
        target.id === admin.id ? 0 : 1,
        target.id,
      );
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
      disconnectUserSockets(target.id);
    }
    if (input.resetMfa) {
      resetMfa(target.id);
    }
    if (input.emailVerified !== undefined) {
      db.prepare('UPDATE users SET email_verified=? WHERE id=?').run(
        input.emailVerified ? 1 : 0,
        target.id,
      );
    }

    if (input.role) {
      syncUserAdminRoom(target.id, target.workspace_id, input.role === 'admin');
    }
    if (input.disabled) {
      disconnectUserSockets(target.id);
    }

    audit({
      workspaceId: target.workspace_id,
      actorId: admin.id,
      action: 'user.update',
      targetType: 'user',
      targetId: target.id,
      detail: { username: input.username, role: input.role, disabled: input.disabled, passwordReset: Boolean(input.newPassword) },
    });
    emitToWorkspace(target.workspace_id, 'members:update', {});
    res.json({ user: workspaceMembers(target.workspace_id, true).find((u) => u.id === target.id) });
  }),
);

adminRouter.post('/users/import', asyncHandler(async (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const schema = z.object({
    csv: z.string().min(1).max(500_000),
    defaultRole: z.enum(['admin', 'moderator', 'member']).default('member'),
    sendWelcome: z.boolean().default(false),
  });
  const input = parse(schema, req.body);
  const lines = input.csv.replace(/\r\n/g, '\n').split('\n').filter((line) => line.trim());
  if (!lines.length) throw new HttpError(400, 'CSV is empty');
  if (lines.length > 501) throw new HttpError(413, 'Import at most 500 users per batch');

  function parseCsvLine(line: string): string[] {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (char === ',' && !quoted) {
        cells.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current.trim());
    return cells;
  }

  const header = parseCsvLine(lines[0]!).map((cell) => cell.toLowerCase());
  const hasHeader = header.includes('email') && (header.includes('name') || header.includes('full name'));
  const columns = hasHeader
    ? { name: header.indexOf('name') >= 0 ? header.indexOf('name') : header.indexOf('full name'), email: header.indexOf('email'), role: header.indexOf('role'), groups: header.indexOf('groups') }
    : { name: 0, email: 1, role: 2, groups: 3 };
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const errors: { line: number; error: string }[] = [];
  const warnings: { line: number; error: string }[] = [];
  const people: { name: string; email: string; role: 'admin' | 'moderator' | 'member'; password: string; groups: { id: string; name: string }[] }[] = [];
  const seen = new Set<string>();
  const findGroup = db.prepare('SELECT id, name FROM groups WHERE workspace_id=? AND lower(name)=lower(?)');

  dataLines.forEach((line, index) => {
    const lineNumber = index + (hasHeader ? 2 : 1);
    const cells = parseCsvLine(line);
    const name = (cells[columns.name] ?? '').trim();
    const email = (cells[columns.email] ?? '').trim().toLowerCase();
    const roleInput = (columns.role >= 0 ? cells[columns.role] : '')?.trim().toLowerCase();
    const role = roleInput === 'admin' || roleInput === 'moderator' || roleInput === 'member'
      ? roleInput
      : input.defaultRole;
    const groupNames = (columns.groups >= 0 ? cells[columns.groups] : '')?.split(';').map((value) => value.trim()).filter(Boolean) ?? [];
    if (!name || !email || !z.string().email().safeParse(email).success) {
      errors.push({ line: lineNumber, error: 'Name and a valid email are required' });
      return;
    }
    if (seen.has(email) || emailTaken(workspace.id, email)) {
      errors.push({ line: lineNumber, error: 'Email already exists' });
      return;
    }
    seen.add(email);
    const groups: { id: string; name: string }[] = [];
    for (const groupName of groupNames) {
      const group = findGroup.get(workspace.id, groupName) as { id: string; name: string } | undefined;
      if (group) groups.push(group);
      else warnings.push({ line: lineNumber, error: `${name} was not added to "${groupName}": there is no such group` });
    }
    people.push({ name, email, role, password: randomBytes(9).toString('base64url'), groups });
  });

  const hashes = await hashPasswords(people.map((person) => person.password));
  const locale = workspaceSettings(workspace).locale;
  const addToGroup = db.prepare('INSERT OR IGNORE INTO group_members (group_id,user_id) VALUES (?,?)');
  const added: ((typeof people)[number] & { id: string })[] = [];
  db.exec('BEGIN');
  try {
    people.forEach((person, index) => {
      // Someone may have signed up with this address while the passwords were hashed.
      if (emailTaken(workspace.id, person.email)) return;
      const id = addAccount({
        workspaceId: workspace.id,
        email: person.email,
        name: person.name,
        passwordHash: hashes[index]!,
        role: person.role,
        locale,
        mustChangePassword: true,
      });
      for (const group of person.groups) addToGroup.run(group.id, id);
      added.push({ ...person, id });
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const created = added.map(({ name, email, role, password, groups }) => ({
    name,
    email,
    role,
    password,
    groups: groups.map((group) => group.name),
  }));
  const emailing = input.sendWelcome && canSendWelcome(workspace.id);
  if (emailing) {
    void sendWelcomeEmails({ workspaceId: workspace.id, adminId: admin.id, origin: publicOrigin(req), people: added });
  }

  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'user.import',
    targetType: 'workspace',
    targetId: workspace.id,
    detail: { created: created.length, errors: errors.length },
  });
  emitToWorkspace(workspace.id, 'members:update', {});
  res.json({ created, errors, warnings, emailing });
}));

adminRouter.get('/workspace', (_req, res) => {
  const workspace = getWorkspace()!;
  const settings = workspaceSettings(workspace);
  res.json({
    workspace: {
      id: workspace.id,
      name: workspace.name,
      inviteCode: workspace.invite_code,
      disabled: Boolean(workspace.disabled_at),
      disabledAt: workspace.disabled_at,
    },
    settings,
    usage: {
      tokensToday: tokensUsedToday(workspace.id),
      tokenBudget: settings.dailyTokenBudget,
    },
  });
});

const workspaceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
});

adminRouter.patch('/workspace', (req, res) => {
  requireAdminUser(req as AuthedRequest);
  const input = parse(workspaceUpdateSchema, req.body);
  const workspace = getWorkspace()!;
  if (input.name) {
    db.prepare('UPDATE workspaces SET name=? WHERE id=?').run(input.name, workspace.id);
    audit({
      workspaceId: workspace.id,
      actorId: (req as AuthedRequest).user!.id,
      action: 'workspace.rename',
      targetType: 'workspace',
      targetId: workspace.id,
      detail: { name: input.name },
    });
  }
  res.json({ ok: true });
});

const settingsPatchSchema = z
  .object({
    attribution: z.enum(['admin', 'bot']).optional(),
    maxQuestionChars: z.number().int().min(100).max(10_000).optional(),
    rateLimitCount: z.number().int().min(0).max(100_000).optional(),
    rateLimitWindowMinutes: z.number().int().min(1).max(1440).optional(),
    dailyTokenBudget: z.number().int().min(0).max(1_000_000_000).optional(),
    dedupeEnabled: z.boolean().optional(),
    dedupeThreshold: z.number().min(0.5).max(0.999).optional(),
    dedupeDays: z.number().int().min(1).max(365).optional(),
    claimTimeoutMinutes: z.number().int().min(2).max(240).optional(),
    aiPaused: z.boolean().optional(),
    locale: z.enum(['en', 'es', 'fr', 'ar']).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    broadcastMentionPermission: z.enum(['admins', 'moderators', 'members']).optional(),
    draftWithoutTag: z.boolean().optional(),
    instantPassages: z.boolean().optional(),
    reviewReminderHours: z.number().int().min(0).max(168).optional(),
    systemPromptExtra: z.string().max(2000).optional(),
    inviteExpiresAt: z.number().int().nullable().optional(),
    allowedEmailDomains: z
      .array(z.string().trim().min(1).max(120))
      .max(30)
      .optional(),
    redactPii: z.boolean().optional(),
    messageRetentionDays: z.number().int().min(0).max(3650).optional(),
    backupEnabled: z.boolean().optional(),
    backupIntervalHours: z.number().int().min(1).max(720).optional(),
    backupRetention: z.number().int().min(1).max(90).optional(),
    requireEmailVerification: z.boolean().optional(),
    promptTemplate: z.string().max(8000).optional(),
    promptVersion: z.number().int().min(1).max(1_000_000).optional(),
  })
  .strict();

adminRouter.patch('/settings', (req, res) => {
  requireAdminUser(req as AuthedRequest);
  const workspace = getWorkspace()!;
  const previous = workspaceSettings(workspace);
  const patch = parse(settingsPatchSchema, req.body) as Partial<WorkspaceSettings>;
  const settings = { ...previous, ...patch };
  if (
    patch.promptVersion === undefined &&
    ((patch.promptTemplate !== undefined && patch.promptTemplate !== previous.promptTemplate) ||
      (patch.systemPromptExtra !== undefined && patch.systemPromptExtra !== previous.systemPromptExtra))
  ) {
    settings.promptVersion = previous.promptVersion + 1;
  }
  db.prepare('UPDATE workspaces SET settings=? WHERE id=?').run(JSON.stringify(settings), workspace.id);
  audit({
    workspaceId: workspace.id,
    actorId: (req as AuthedRequest).user!.id,
    action: 'settings.update',
    targetType: 'workspace',
    targetId: workspace.id,
    detail: patch as Record<string, unknown>,
  });
  emitToAdmins(workspace.id, 'settings:update', { settings });
  res.json({ settings });
});

adminRouter.post('/invite/rotate', (_req, res) => {
  const workspace = getWorkspace()!;
  const code = randomBytes(5).toString('hex').toUpperCase();
  db.prepare('UPDATE workspaces SET invite_code=? WHERE id=?').run(code, workspace.id);
  audit({
    workspaceId: workspace.id,
    actorId: (_req as AuthedRequest).user!.id,
    action: 'invite.rotate',
    targetType: 'workspace',
    targetId: workspace.id,
  });
  res.json({ inviteCode: code });
});

adminRouter.post('/workspace/disable', (req, res) => {
  const workspace = getWorkspace()!;
  if (workspace.disabled_at) {
    res.json({ ok: true, alreadyDisabled: true });
    return;
  }
  db.prepare('UPDATE workspaces SET disabled_at=? WHERE id=?').run(now(), workspace.id);
  audit({
    workspaceId: workspace.id,
    actorId: (req as AuthedRequest).user!.id,
    action: 'workspace.disable',
    targetType: 'workspace',
    targetId: workspace.id,
  });
  emitToWorkspace(workspace.id, 'workspace:disabled', {});
  setTimeout(() => disconnectWorkspaceSockets(workspace.id), 400);
  res.json({ ok: true });
});

adminRouter.post('/workspace/enable', (req, res) => {
  const workspace = getWorkspace()!;
  db.prepare('UPDATE workspaces SET disabled_at=NULL WHERE id=?').run(workspace.id);
  audit({
    workspaceId: workspace.id,
    actorId: (req as AuthedRequest).user!.id,
    action: 'workspace.enable',
    targetType: 'workspace',
    targetId: workspace.id,
  });
  emitToWorkspace(workspace.id, 'workspace:enabled', {});
  res.json({ ok: true });
});

const smtpSchema = z.object({
  host: z.string().trim().max(255).default(''),
  port: z.number().int().min(1).max(65535).default(587),
  secure: z.boolean().default(false),
  username: z.string().trim().max(255).default(''),
  password: z.string().max(500).optional(),
  fromName: z.string().trim().max(120).default(''),
  fromEmail: z.string().trim().max(255).default(''),
  enabled: z.boolean().default(true),
});

adminRouter.get('/email', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({ email: smtpSummary(workspace.id) });
});

adminRouter.put('/email', (req, res) => {
  const workspace = getWorkspace()!;
  const input = parse(smtpSchema, req.body);
  if (input.enabled && !input.host) throw new HttpError(400, 'SMTP host is required');
  if (input.enabled && !input.fromEmail) throw new HttpError(400, 'A From email is required');
  if (input.fromEmail && !z.string().email().safeParse(input.fromEmail).success) {
    throw new HttpError(400, 'From email is not valid');
  }
  const summary = saveSmtpConfig(workspace.id, input);
  emitToAdmins(workspace.id, 'email:update', summary);
  res.json({ email: summary });
});

const emailTestSchema = z.object({ to: z.string().trim().email().optional() });

adminRouter.post(
  '/email/test',
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const admin = (req as AuthedRequest).user!;
    const input = parse(emailTestSchema, req.body ?? {});
    const config = getSmtpConfig(workspace.id);
    if (!config?.enabled || !config.host || !config.fromEmail) {
      throw new HttpError(400, 'Configure and enable SMTP before sending a test email');
    }
    try {
      await sendTestEmail(config, input.to || admin.email);
    } catch (error) {
      throw new HttpError(502, `Email test failed: ${(error as Error).message}`);
    }
    res.json({ ok: true });
  }),
);

adminRouter.get('/gaps', (req, res) => {
  const days = Math.min(90, Math.max(1, Math.round(Number(req.query.days)) || 7));
  res.json({ gaps: listGaps(getWorkspace()!.id, days) });
});

adminRouter.get('/quality', (_req, res) => {
  const workspace = getWorkspace()!;
  const draftCounts = db
    .prepare('SELECT status, COUNT(*) AS total FROM ai_drafts WHERE workspace_id=? GROUP BY status')
    .all(workspace.id) as unknown as { status: string; total: number }[];
  const drafts = Object.fromEntries(draftCounts.map((row) => [row.status, Number(row.total)]));
  const reuse = db
    .prepare('SELECT COUNT(*) AS total FROM ai_drafts WHERE workspace_id=? AND reused_from IS NOT NULL')
    .get(workspace.id) as { total: number };
  const feedback = db
    .prepare(
      `SELECT SUM(CASE WHEN helpful=1 THEN 1 ELSE 0 END) AS helpful,
              SUM(CASE WHEN helpful=0 THEN 1 ELSE 0 END) AS not_helpful,
              COUNT(*) AS total
       FROM answer_feedback WHERE workspace_id=?`,
    )
    .get(workspace.id) as { helpful: number; not_helpful: number; total: number };
  const usage = db
    .prepare(
      'SELECT COALESCE(SUM(tokens_in + tokens_out),0) AS total FROM ai_usage WHERE workspace_id=?',
    )
    .get(workspace.id) as { total: number };
  const open = db
    .prepare(
      `SELECT COUNT(*) AS total FROM messages m JOIN channels c ON c.id=m.channel_id
       WHERE c.workspace_id=? AND m.deleted_at IS NULL AND m.question_state IN ('open','answered')`,
    )
    .get(workspace.id) as { total: number };
  const resolved = db
    .prepare(
      `SELECT COUNT(*) AS total FROM messages m JOIN channels c ON c.id=m.channel_id
       WHERE c.workspace_id=? AND m.deleted_at IS NULL AND m.question_state='resolved'`,
    )
    .get(workspace.id) as { total: number };

  res.json({
    drafts,
    reuse: Number(reuse.total) || 0,
    feedback: {
      helpful: Number(feedback.helpful) || 0,
      notHelpful: Number(feedback.not_helpful) || 0,
      total: Number(feedback.total) || 0,
    },
    tokensUsed: Number(usage.total) || 0,
    openQuestions: Number(open.total) || 0,
    resolvedQuestions: Number(resolved.total) || 0,
  });
});

adminRouter.get('/audit', (req, res) => {
  const workspace = getWorkspace()!;
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const rows = db
    .prepare(
      `SELECT a.*, u.name AS actor_name FROM audit_log a
       LEFT JOIN users u ON u.id=a.actor_id
       WHERE a.workspace_id=? ORDER BY a.created_at DESC LIMIT ?`,
    )
    .all(workspace.id, limit) as unknown as {
    id: string;
    actor_id: string | null;
    actor_name: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    detail: string;
    created_at: number;
  }[];
  res.json({
    entries: rows.map((row) => ({
      id: row.id,
      actor: row.actor_name,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      detail: row.detail,
      createdAt: row.created_at,
    })),
  });
});

adminRouter.get('/export', (req, res) => {
  const workspace = getWorkspace()!;
  const users = db
    .prepare(
      "SELECT id,name,email,role,avatar,disabled,created_at FROM users WHERE workspace_id=? AND role != 'bot'",
    )
    .all(workspace.id);
  const channels = db.prepare('SELECT * FROM channels WHERE workspace_id=?').all(workspace.id);
  const messages = db
    .prepare(
      `SELECT m.* FROM messages m JOIN channels c ON c.id=m.channel_id WHERE c.workspace_id=?`,
    )
    .all(workspace.id);
  // Anonymous questions stay anonymous in the export too.
  for (const message of messages) if (message.anonymous) message.user_id = null;
  const approvedAnswers = db.prepare('SELECT * FROM approved_answers WHERE workspace_id=?').all(workspace.id);
  const documents = db.prepare('SELECT * FROM kb_documents WHERE workspace_id=?').all(workspace.id);
  const chunks = db
    .prepare(
      `SELECT c.id,c.document_id,c.ord,c.text,c.meta FROM kb_chunks c
       JOIN kb_documents d ON d.id=c.document_id WHERE d.workspace_id=?`,
    )
    .all(workspace.id);
  const auditEntries = db.prepare('SELECT * FROM audit_log WHERE workspace_id=? ORDER BY created_at').all(workspace.id);
  const payload = {
    exportedAt: new Date().toISOString(),
    workspace: {
      id: workspace.id,
      name: workspace.name,
      createdAt: workspace.created_at,
      settings: JSON.parse(workspace.settings),
    },
    users,
    channels,
    messages,
    approvedAnswers,
    documents,
    chunks,
    audit: auditEntries,
  };
  audit({ workspaceId: workspace.id, actorId: (req as AuthedRequest).user!.id, action: 'workspace.export' });
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="accord-export-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  res.type('application/json');
  res.send(JSON.stringify(payload, null, 2));
});

adminRouter.post('/retention/run', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  runRetentionCleanup(workspace);
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'retention.run',
    targetType: 'workspace',
    targetId: workspace.id,
  });
  res.json({ ok: true });
});

adminRouter.get('/backups', (_req, res) => {
  res.json({ backups: listBackups(), offsite: offsiteStatus() });
});

// Answers immediately: a first upload can take hours. The page polls the status.
adminRouter.post('/backups/offsite', (req, res) => {
  const status = offsiteStatus();
  if (!status.configured || status.problem) {
    throw new HttpError(400, status.problem ?? 'Off-site backup is not set up.');
  }
  void runOffsiteBackup();
  audit({
    workspaceId: getWorkspace()!.id,
    actorId: (req as AuthedRequest).user!.id,
    action: 'backup.offsite',
    targetType: 'backup',
  });
  res.status(202).json({ offsite: offsiteStatus() });
});

adminRouter.post('/backups', asyncHandler(async (req, res) => {
  const workspace = getWorkspace()!;
  const admin = req.user!;
  const backup = await createBackup('manual');
  pruneBackups(workspaceSettings(workspace).backupRetention);
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'backup.create',
    targetType: 'backup',
    targetId: backup.name,
  });
  res.status(201).json({ backup });
}));

adminRouter.get('/backups/:name/download', (req, res) => {
  const name = String(req.params.name ?? '');
  const backup = listBackups().find((entry) => entry.name === name);
  if (!backup) throw new HttpError(404, 'Backup not found');
  res.download(backupPath(backup.name), backup.name);
});

adminRouter.delete('/backups/:name', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const name = String(req.params.name ?? '');
  const removed = removeBackup(name);
  if (!removed) throw new HttpError(404, 'Backup not found');
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'backup.delete',
    targetType: 'backup',
    targetId: name,
  });
  res.json({ ok: true });
});

const deleteWorkspaceSchema = z.object({ confirmName: z.string().min(1).max(120) });

adminRouter.post('/workspace/delete', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const input = parse(deleteWorkspaceSchema, req.body);
  if (input.confirmName.trim() !== workspace.name) {
    throw new HttpError(400, 'Workspace name does not match');
  }

  db.exec('PRAGMA secure_delete=ON');
  db.exec('BEGIN');
  try {
    db.prepare(
      `DELETE FROM announcement_acks WHERE message_id IN (
         SELECT m.id FROM messages m JOIN channels c ON c.id=m.channel_id WHERE c.workspace_id=?
       )`,
    ).run(workspace.id);
    db.prepare('DELETE FROM answer_feedback WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM notifications WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM ai_usage WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM approved_answers WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM ai_drafts WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM provider_configs WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM audit_log WHERE workspace_id=?').run(workspace.id);
    db.prepare('DELETE FROM workspaces WHERE id=?').run(workspace.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  sweepStoredFiles();
  disconnectWorkspaceSockets(workspace.id);
  try {
    db.exec('VACUUM');
  } catch {
    // ignore compaction failure; rows are already deleted
  }
  void admin;
  res.json({ ok: true });
});

adminRouter.get('/evals', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({ evals: listEvals(workspace.id) });
});

const expectedSourceSchema = z.object({
  document: z.union([z.string().trim().min(1).max(200), z.array(z.string().trim().min(1).max(200)).min(1).max(6)]),
  pages: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
  passage: z.string().trim().max(200).optional(),
});
const evalSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  expectedKeywords: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  tags: z.array(z.string().trim().max(60)).max(12).default([]),
  expectedSources: z.array(expectedSourceSchema).max(6).default([]),
  note: z.string().trim().max(200).default(''),
  sourceMessageId: z.string().max(100).optional(),
});

function insertEval(workspaceId: string, adminId: string, input: z.infer<typeof evalSchema>): string {
  const id = newId();
  db.prepare(
    `INSERT INTO ai_evals (id,workspace_id,question,expected_keywords,tags,expected_sources,note,source_message_id,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    workspaceId,
    input.question,
    JSON.stringify(input.expectedKeywords),
    JSON.stringify(normalizeTags(input.tags)),
    JSON.stringify(cleanExpected(input.expectedSources)),
    input.note,
    input.sourceMessageId ?? null,
    adminId,
    now(),
  );
  return id;
}

adminRouter.post('/evals', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const input = parse(evalSchema, req.body);
  const id = insertEval(workspace.id, admin.id, input);
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'eval.create',
    targetType: 'eval',
    targetId: id,
  });
  res.status(201).json({ evals: listEvals(workspace.id) });
});

adminRouter.put('/evals/:id', (req, res) => {
  const workspace = getWorkspace()!;
  const input = parse(evalSchema, req.body);
  const changed = db
    .prepare(
      `UPDATE ai_evals SET question=?, expected_keywords=?, tags=?, expected_sources=?, note=?, last_retrieval=NULL
       WHERE id=? AND workspace_id=?`,
    )
    .run(
      input.question,
      JSON.stringify(input.expectedKeywords),
      JSON.stringify(normalizeTags(input.tags)),
      JSON.stringify(cleanExpected(input.expectedSources)),
      input.note,
      param(req, 'id'),
      workspace.id,
    );
  if (!changed.changes) throw new HttpError(404, 'Evaluation not found');
  res.json({ evals: listEvals(workspace.id) });
});

/** Adds a test set file (format accord-retrieval-tests@1). Questions already in the set are skipped. */
const importSchema = z.object({
  format: z.literal('accord-retrieval-tests@1').optional(),
  questions: z
    .array(
      evalSchema.omit({ sourceMessageId: true }).extend({
        keywords: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
        expect: z.array(expectedSourceSchema).max(6).optional(),
        module: z.union([z.number(), z.string()]).optional(),
        lesson: z.string().max(120).optional(),
      }).partial({ expectedKeywords: true, expectedSources: true, note: true, tags: true }),
    )
    .min(1)
    .max(1000),
});

adminRouter.post('/evals/import', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const input = parse(importSchema, req.body);
  const have = new Set(
    (db.prepare('SELECT question FROM ai_evals WHERE workspace_id=?').all(workspace.id) as { question: string }[]).map((r) =>
      r.question.trim().toLowerCase(),
    ),
  );
  let added = 0;
  let skipped = 0;
  for (const q of input.questions) {
    if (have.has(q.question.trim().toLowerCase())) {
      skipped += 1;
      continue;
    }
    const note = q.note || [q.module !== undefined ? `Module ${q.module}` : '', q.lesson ?? ''].filter(Boolean).join(' · ');
    insertEval(workspace.id, admin.id, {
      question: q.question,
      expectedKeywords: q.expectedKeywords?.length ? q.expectedKeywords : (q.keywords ?? []),
      tags: q.tags ?? [],
      expectedSources: q.expectedSources?.length ? q.expectedSources : (q.expect ?? []),
      note,
    });
    have.add(q.question.trim().toLowerCase());
    added += 1;
  }
  audit({ workspaceId: workspace.id, actorId: admin.id, action: 'eval.import', targetType: 'eval', detail: { added, skipped } });
  res.json({ added, skipped, evals: listEvals(workspace.id) });
});

adminRouter.get('/evals/export', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({
    format: 'accord-retrieval-tests@1',
    name: `${workspace.name}: retrieval test set`,
    questions: listEvals(workspace.id).map((e) => ({
      question: e.question,
      expect: e.expectedSources,
      keywords: e.expectedKeywords,
      tags: e.tags,
      note: e.note,
    })),
  });
});

/** A real student question from the chat, added to the test set (the expected source is chosen afterwards). */
adminRouter.post('/evals/from-message', (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const { messageId } = parse(z.object({ messageId: z.string().min(1).max(100) }), req.body);
  const message = db
    .prepare(
      `SELECT m.id, m.body, c.name AS channel_name, c.kb_scopes FROM messages m JOIN channels c ON c.id=m.channel_id
       WHERE m.id=? AND c.workspace_id=? AND m.deleted_at IS NULL`,
    )
    .get(messageId, workspace.id) as { id: string; body: string; channel_name: string; kb_scopes: string } | undefined;
  if (!message) throw new HttpError(404, 'Message not found');
  const question = message.body.replace(/<@[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!question) throw new HttpError(400, 'That message has no text to test with.');
  const existing = db.prepare('SELECT id FROM ai_evals WHERE workspace_id=? AND (source_message_id=? OR lower(question)=lower(?))').get(workspace.id, message.id, question) as { id: string } | undefined;
  if (existing) return res.json({ id: existing.id, existed: true, evals: listEvals(workspace.id) });
  const id = insertEval(workspace.id, admin.id, {
    question,
    expectedKeywords: [],
    tags: safeJson<string[]>(message.kb_scopes, []),
    expectedSources: [],
    note: `From #${message.channel_name}`,
    sourceMessageId: message.id,
  });
  res.status(201).json({ id, existed: false, evals: listEvals(workspace.id) });
});

adminRouter.post('/evals/check', asyncHandler(async (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as AuthedRequest).user!;
  const { ids } = parse(z.object({ ids: z.array(z.string()).max(1000).optional() }), req.body ?? {});
  const summary = await checkAllRetrieval(workspace.id, admin.id, ids);
  res.json({ summary, history: retrievalHistory(workspace.id), evals: listEvals(workspace.id) });
}));

adminRouter.get('/evals/history', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({ history: retrievalHistory(workspace.id) });
});

adminRouter.delete('/evals/:id', (req, res) => {
  const workspace = getWorkspace()!;
  db.prepare('DELETE FROM ai_eval_runs WHERE eval_id=? AND workspace_id=?').run(param(req, 'id'), workspace.id);
  db.prepare('DELETE FROM ai_evals WHERE id=? AND workspace_id=?').run(param(req, 'id'), workspace.id);
  res.json({ ok: true });
});

adminRouter.post('/evals/:id/run', asyncHandler(async (req, res) => {
  const workspace = getWorkspace()!;
  try {
    const result = await runEval(param(req, 'id'), workspace.id);
    res.json(result);
  } catch (error) {
    throw new HttpError(502, (error as Error).message);
  }
}));

const chatProviders = [
  'openai', 'anthropic', 'deepseek', 'openrouter', 'groq', 'together', 'mistral',
  'ollama', 'lmstudio', 'vllm', 'custom', 'mock',
] as const;
const embeddingProviders = [
  'builtin', 'off', 'openai', 'deepseek', 'openrouter', 'groq', 'together', 'mistral', 'ollama',
  'lmstudio', 'vllm', 'custom', 'mock',
] as const;
const searchProviders = ['tavily', 'brave', 'searxng'] as const;

function providerKind(value: string): ProviderKind {
  if (value === 'chat' || value === 'chat_fallback' || value === 'embedding' || value === 'search') {
    return value;
  }
  throw new HttpError(404, 'Unknown provider kind');
}

function assertProviderKind(kind: ProviderKind, provider: string): void {
  const list =
    kind === 'chat' || kind === 'chat_fallback'
      ? chatProviders
      : kind === 'embedding'
        ? embeddingProviders
        : searchProviders;
  if (!(list as readonly string[]).includes(provider)) {
    throw new HttpError(400, `Provider "${provider}" cannot be used for ${kind}`);
  }
}

adminRouter.get('/embeddings/status', (_req, res) => {
  res.json(embeddingStatus(getWorkspace()!.id));
});

adminRouter.get('/providers', (_req, res) => {
  const workspace = getWorkspace()!;
  res.json({
    chat: providerSummary(workspace.id, 'chat'),
    chatFallback: providerSummary(workspace.id, 'chat_fallback'),
    embedding: providerSummary(workspace.id, 'embedding'),
    search: providerSummary(workspace.id, 'search'),
  });
});

const providerSchema = z.object({
  provider: z.string().min(1).max(40),
  baseUrl: z.string().max(500).default(''),
  model: z.string().max(200).default(''),
  apiKey: z.string().max(500).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

adminRouter.put(
  '/providers/:kind',
  asyncHandler(async (req, res) => {
    const kind = providerKind(param(req, 'kind'));
    const input = parse(providerSchema, req.body);
    assertProviderKind(kind, input.provider);
    const local = input.provider === 'builtin' || input.provider === 'off';
    if (input.provider !== 'mock' && kind !== 'search' && !local && !input.baseUrl) {
      throw new HttpError(400, 'Base URL is required');
    }
    if (kind !== 'search' && !input.model && input.provider !== 'mock' && !local) {
      throw new HttpError(400, 'Model ID is required');
    }
    if (local) { input.baseUrl = ''; input.model = input.provider === 'builtin' ? BUILTIN_MODEL : ''; input.apiKey = ''; }
    const workspace = getWorkspace()!;
    const summary = saveProviderConfig(workspace.id, kind, {
      provider: input.provider,
      baseUrl: input.baseUrl,
      model: input.model,
      apiKey: input.apiKey,
      extra: input.extra,
    });
    audit({
      workspaceId: workspace.id,
      actorId: (req as AuthedRequest).user!.id,
      action: 'provider.update',
      targetType: 'provider',
      targetId: kind,
      detail: { provider: input.provider, model: input.model },
    });
    if (kind === 'chat' || kind === 'chat_fallback' || kind === 'embedding') {
      emitToAdmins(workspace.id, 'providers:update', { kind });
    }
    if (kind === 'embedding') scheduleBackfill(workspace.id);   // embed what the new model hasn't seen yet
    res.json({ config: summary });
  }),
);

const testSchema = z.object({
  provider: z.string().min(1).optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

adminRouter.post(
  '/providers/:kind/test',
  asyncHandler(async (req, res) => {
    const kind = providerKind(param(req, 'kind'));
    const workspace = getWorkspace()!;
    const stored = getProviderConfig(workspace.id, kind);
    const input = parse(testSchema, req.body ?? {});
    const provider = input.provider || stored?.provider;
    if (!provider) throw new HttpError(400, 'Choose a provider first');
    assertProviderKind(kind, provider);
    const maskedKey = input.apiKey && !input.apiKey.startsWith('•') ? input.apiKey : stored?.apiKey || '';
    const result = await testProvider(kind, {
      provider,
      baseUrl: (input.baseUrl ?? stored?.baseUrl ?? '').trim(),
      model: input.model ?? stored?.model ?? '',
      apiKey: maskedKey,
      extra: input.extra ?? stored?.extra ?? {},
    });
    res.json(result);
  }),
);

adminRouter.delete('/providers/:kind', (req, res) => {
  const kind = providerKind(param(req, 'kind'));
  const workspace = getWorkspace()!;
  db.prepare('DELETE FROM provider_configs WHERE workspace_id=? AND kind=?').run(workspace.id, kind);
  audit({
    workspaceId: workspace.id,
    actorId: (req as AuthedRequest).user!.id,
    action: 'provider.delete',
    targetType: 'provider',
    targetId: kind,
  });
  res.json({ ok: true });
});

adminRouter.get('/drafts', (req, res) => {
  const workspace = getWorkspace()!;
  const mode = req.query.status === 'failed' ? 'failed' : 'active';
  res.json({ drafts: listDrafts(workspace.id, mode) });
});

adminRouter.get('/drafts/:id', (req, res) => {
  const workspace = getWorkspace()!;
  const draft = getDraft(param(req, 'id'));
  if (!draft || draft.workspace_id !== workspace.id) throw new HttpError(404, 'Draft not found');
  res.json({ draft: serializeDraft(draft) });
});

adminRouter.post('/drafts/:id/claim', (req, res) => {
  const workspace = getWorkspace()!;
  const draft = getDraft(param(req, 'id'));
  if (!draft || draft.workspace_id !== workspace.id) throw new HttpError(404, 'Draft not found');
  const admin = (req as AuthedRequest).user!;
  res.json({ draft: serializeDraft(claimDraft(draft.id, admin.id)) });
});

adminRouter.post('/drafts/:id/release', (req, res) => {
  const workspace = getWorkspace()!;
  const draft = getDraft(param(req, 'id'));
  if (!draft || draft.workspace_id !== workspace.id) throw new HttpError(404, 'Draft not found');
  const admin = (req as AuthedRequest).user!;
  res.json({ draft: serializeDraft(releaseDraft(draft.id, admin.id)) });
});

const approveSchema = z.object({
  text: z.string().min(1).max(20_000),
  addToKb: z.boolean().optional().default(false),
});

adminRouter.post('/drafts/:id/approve', (req, res) => {
  const workspace = getWorkspace()!;
  const draft = getDraft(param(req, 'id'));
  if (!draft || draft.workspace_id !== workspace.id) throw new HttpError(404, 'Draft not found');
  const admin = (req as AuthedRequest).user!;
  const input = parse(approveSchema, req.body);
  const result = approveDraft({
    draftId: draft.id,
    adminId: admin.id,
    adminName: admin.name,
    finalText: input.text,
    addToKb: input.addToKb,
  });
  res.json({
    messageId: result.messageId,
    draft: serializeDraft(result.draft),
    kbWarning: result.kbWarning,
  });
});

const rejectSchema = z.object({
  answer: z.string().max(20_000).optional(),
  addToKb: z.boolean().optional().default(false),
});

adminRouter.post('/drafts/:id/reject', (req, res) => {
  const workspace = getWorkspace()!;
  const draft = getDraft(param(req, 'id'));
  if (!draft || draft.workspace_id !== workspace.id) throw new HttpError(404, 'Draft not found');
  const admin = (req as AuthedRequest).user!;
  const input = parse(rejectSchema, req.body ?? {});
  const result = rejectDraft({
    draftId: draft.id,
    adminId: admin.id,
    adminName: admin.name,
    answer: input.answer,
    addToKb: input.addToKb,
  });
  res.json({ messageId: result.messageId, draft: serializeDraft(result.draft) });
});

