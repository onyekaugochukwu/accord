import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { allWorkspaces, db } from './db.js';
import { env } from './env.js';
import { filesDir, storedFilePath } from './files.js';
import { createNotification } from './notifications.js';
import { CRYPT_ROOT, CURRENT, HISTORY, offsiteProblem, rclone } from './rclone.js';
import { snapshotDatabase } from './snapshot.js';
import { now } from './util.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const OVERDUE_MS = 2 * DAY;

interface SavedStatus {
  configuredAt: number | null;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  warning: string | null;
  warnedAt: number | null;
}

const statusPath = join(env.dataDir, 'offsite-status.json');
const stagingDir = join(env.dataDir, 'offsite-staging');

// Kept beside the database, not in it, so restoring an older database does not rewind it.
function readStatus(): SavedStatus {
  const empty: SavedStatus = {
    configuredAt: null, lastAttemptAt: null, lastSuccessAt: null, lastError: null, warning: null, warnedAt: null,
  };
  try {
    return { ...empty, ...(JSON.parse(readFileSync(statusPath, 'utf8')) as Partial<SavedStatus>) };
  } catch {
    return empty;
  }
}

function saveStatus(patch: Partial<SavedStatus>): void {
  const temporary = `${statusPath}.tmp`;
  writeFileSync(temporary, JSON.stringify({ ...readStatus(), ...patch }));
  renameSync(temporary, statusPath);
}

let active: Promise<void> | null = null;

function isOverdue(status: SavedStatus): boolean {
  const since = status.lastSuccessAt ?? status.configuredAt;
  return since !== null && now() - since > OVERDUE_MS;
}

export function offsiteStatus() {
  const problem = offsiteProblem();
  const status = readStatus();
  return {
    configured: problem !== 'off',
    problem: problem === 'off' ? null : problem,
    running: active !== null,
    lastAttemptAt: status.lastAttemptAt,
    lastSuccessAt: status.lastSuccessAt,
    lastError: status.lastError,
    warning: status.warning,
    overdue: problem !== 'off' && isOverdue(status),
    historyDays: env.offsite.historyDays,
  };
}

function missingFiles(): number {
  const rows = db.prepare('SELECT id FROM stored_files').all() as { id: string }[];
  return rows.filter((row) => !existsSync(join(filesDir, storedFilePath(row.id)))).length;
}

async function pruneHistory(): Promise<void> {
  const runs = (await rclone('lsf', '--dirs-only', CRYPT_ROOT)).includes('history/')
    ? (await rclone('lsf', '--dirs-only', HISTORY)).split('\n')
    : [];
  const cutoff = now() - env.offsite.historyDays * DAY;
  for (const entry of runs) {
    const name = entry.replace(/\/$/, '');
    const at = Date.parse(name.replace(/T(\d\d)-(\d\d)-(\d\d)Z$/, 'T$1:$2:$3Z'));
    // Google Drive would otherwise keep expired backups in its trash for another month.
    if (Number.isFinite(at) && at < cutoff) await rclone('purge', '--drive-use-trash=false', `${HISTORY}/${name}`);
  }
}

async function backUp(): Promise<string | null> {
  const users = db.prepare("SELECT COUNT(*) AS total FROM users WHERE role != 'bot'").get() as { total: number };
  if (!Number(users.total)) {
    throw new Error('This server has no accounts yet, so nothing was backed up. Restore first if you are recovering.');
  }
  const history = `${HISTORY}/${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}Z`;
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  mkdirSync(filesDir, { recursive: true });
  try {
    const snapshot = join(stagingDir, 'accord.db');
    await snapshotDatabase(snapshot);
    for (const name of ['secret.key', 'vapid.json']) {
      if (existsSync(join(env.dataDir, name))) copyFileSync(join(env.dataDir, name), join(stagingDir, name));
    }

    // If files have vanished from this server, keep the remote copies: they may be the only ones left.
    const missing = missingFiles();
    await rclone(
      missing ? 'copy' : 'sync', filesDir, `${CURRENT}/files`,
      '--exclude', '/incoming/**', '--backup-dir', `${history}/files`,
    );
    // The database goes last, so the newest one never refers to files that are still uploading.
    await rclone('sync', stagingDir, `${CURRENT}/state`, '--backup-dir', `${history}/state`);
    const [uploaded] = JSON.parse(await rclone('lsjson', `${CURRENT}/state/accord.db`)) as { Size: number }[];
    if (uploaded?.Size !== statSync(snapshot).size) throw new Error('The uploaded database has the wrong size.');

    if (missing) {
      return `${missing} stored ${missing === 1 ? 'file is' : 'files are'} missing from this server. Older off-site copies were kept.`;
    }
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
  try {
    await pruneHistory();
  } catch (error) {
    return `The backup is complete, but old history could not be removed: ${(error as Error).message}`;
  }
  return null;
}

function warnAdmins(title: string, body: string): void {
  const { warnedAt } = readStatus();
  if (warnedAt && now() - warnedAt < DAY) return;
  for (const workspace of allWorkspaces()) {
    const admins = db
      .prepare("SELECT id FROM users WHERE workspace_id=? AND role='admin' AND disabled=0")
      .all(workspace.id) as { id: string }[];
    for (const admin of admins) {
      createNotification({ workspaceId: workspace.id, userId: admin.id, kind: 'backup', title, body });
    }
  }
  saveStatus({ warnedAt: now() });
}

/** Runs a backup, or joins the one already running. Failures are recorded and reported, not thrown. */
export function runOffsiteBackup(): Promise<void> {
  active ??= (async () => {
    saveStatus({ lastAttemptAt: now() });
    try {
      const problem = offsiteProblem();
      if (problem) throw new Error(problem === 'off' ? 'Off-site backup is not set up.' : problem);
      const warning = await backUp();
      saveStatus({ lastSuccessAt: now(), lastError: null, warning, ...(warning ? {} : { warnedAt: null }) });
      console.log(`[accord] off-site backup finished${warning ? `: ${warning}` : ''}`);
      if (warning) warnAdmins('The off-site backup needs attention', warning);
    } catch (error) {
      const message = (error as Error).message;
      saveStatus({ lastError: message });
      console.warn('[accord] off-site backup failed:', message);
      warnAdmins('The off-site backup failed', message);
    } finally {
      active = null;
    }
  })();
  return active;
}

/** The most recent nightly start time at or before `at`. */
function latestSlot(at: number): number {
  const slot = new Date(at);
  slot.setUTCHours(env.offsite.hourUtc, 0, 0, 0);
  return slot.getTime() > at ? slot.getTime() - DAY : slot.getTime();
}

/** True when tonight's backup has not succeeded yet. Failed attempts are retried about every hour. */
export function offsiteDue(
  status: { lastSuccessAt: number | null; lastAttemptAt: number | null; lastError: string | null },
  at: number,
): boolean {
  if (status.lastError && status.lastAttemptAt && at - status.lastAttemptAt < 0.9 * HOUR) return false;
  return status.lastSuccessAt === null || status.lastSuccessAt < latestSlot(at);
}

let scheduled = false;

export function startOffsiteScheduler(): void {
  if (scheduled || offsiteProblem() === 'off') return;
  scheduled = true;
  if (!readStatus().configuredAt) saveStatus({ configuredAt: now() });
  const tick = () => {
    const status = readStatus();
    if (isOverdue(status)) {
      warnAdmins(
        'The off-site backup is overdue',
        'No off-site backup has finished in the last two days. Check Settings → Workspace → Backups.',
      );
    }
    if (!active && offsiteDue(status, now())) void runOffsiteBackup();
  };
  setTimeout(tick, 2 * 60_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}
