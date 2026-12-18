import { allWorkspaces, db, workspaceSettings, type WorkspaceRow } from './db.js';
import { audit } from './audit.js';
import { sweepStoredFiles } from './files.js';
import { now } from './util.js';

export function runRetentionCleanup(workspace?: WorkspaceRow): void {
  const workspaces = workspace ? [workspace] : allWorkspaces();
  for (const current of workspaces) {
    const settings = workspaceSettings(current);
    if (settings.messageRetentionDays <= 0) continue;
    const cutoff = now() - settings.messageRetentionDays * 24 * 60 * 60 * 1000;
    const result = db
      .prepare(
        `UPDATE messages SET body='', deleted_at=?
         WHERE deleted_at IS NULL AND created_at < ?
           AND channel_id IN (SELECT id FROM channels WHERE workspace_id=?)`,
      )
      .run(now(), cutoff, current.id);
    if (result.changes > 0) {
      sweepStoredFiles();
      audit({
        workspaceId: current.id,
        action: 'retention.cleanup',
        targetType: 'workspace',
        targetId: current.id,
        detail: { messages: result.changes, days: settings.messageRetentionDays },
      });
      console.log(`[accord] retention removed ${result.changes} messages in ${current.name}`);
    }
  }
}

let scheduled = false;

export function startRetentionScheduler(): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    try {
      runRetentionCleanup();
      setInterval(() => {
        try {
          runRetentionCleanup();
        } catch (error) {
          console.warn('[accord] retention cleanup failed:', (error as Error).message);
        }
      }, 24 * 60 * 60_000).unref();
    } catch (error) {
      console.warn('[accord] retention cleanup failed:', (error as Error).message);
    }
  }, 120_000).unref();
}
