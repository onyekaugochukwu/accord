import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { allWorkspaces, db, workspaceSettings } from './db.js';
import { env } from './env.js';
import { now } from './util.js';

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: number;
}

const backupDir = join(env.dataDir, 'backups');

function ensureDir(): void {
  mkdirSync(backupDir, { recursive: true });
}

export function backupPath(name: string): string {
  return join(backupDir, name.replace(/[^a-zA-Z0-9._-]/g, ''));
}

export function listBackups(): BackupInfo[] {
  ensureDir();
  return readdirSync(backupDir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => {
      const info = statSync(join(backupDir, name));
      return { name, size: info.size, createdAt: info.mtimeMs };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function createBackup(tag = 'manual'): BackupInfo {
  ensureDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let name = `accord-${stamp}-${tag}.db`;
  if (existsSync(join(backupDir, name))) name = `accord-${stamp}-${tag}-${Date.now()}.db`;
  const path = join(backupDir, name);
  db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  const info = statSync(path);
  return { name, size: info.size, createdAt: info.mtimeMs };
}

export function pruneBackups(keep: number): void {
  const backups = listBackups();
  for (const backup of backups.slice(Math.max(keep, 1))) {
    try {
      unlinkSync(backupPath(backup.name));
    } catch {
      // ignore
    }
  }
}

export function removeBackup(name: string): boolean {
  try {
    unlinkSync(backupPath(name));
    return true;
  } catch {
    return false;
  }
}

let scheduled = false;

export function startBackupScheduler(): void {
  if (scheduled) return;
  scheduled = true;

  const tick = () => {
    const enabled = allWorkspaces()
      .map((workspace) => ({ workspace, settings: workspaceSettings(workspace) }))
      .filter((entry) => entry.settings.backupEnabled);
    if (!enabled.length) return;
    const interval = Math.min(...enabled.map((entry) => entry.settings.backupIntervalHours));
    const retention = Math.max(...enabled.map((entry) => entry.settings.backupRetention));
    const backups = listBackups();
    const latest = backups[0]?.createdAt ?? 0;
    if (now() - latest < interval * 60 * 60 * 1000) return;
    try {
      createBackup('auto');
      pruneBackups(retention);
      console.log('[accord] automatic backup created');
    } catch (error) {
      console.warn('[accord] automatic backup failed:', (error as Error).message);
    }
  };

  setTimeout(tick, 60_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
