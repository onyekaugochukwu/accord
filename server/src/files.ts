import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError, newId, now } from './util.js';

export interface StoredFileRow {
  id: string;
  workspace_id: string;
  uploader_id: string;
  purpose: 'attachment' | 'kb' | 'study';
  channel_id: string | null;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  created_at: number;
  attached_at: number | null;
}

const MB = 1024 * 1024;
const UNATTACHED_TTL_MS = 24 * 60 * 60 * 1000;

export const filesDir = join(env.dataDir, 'files');
const incomingDir = join(filesDir, 'incoming');

// Files live at files/<first two id characters>/<id>; the uploaded name never touches the disk.
export function storedFilePath(id: string): string {
  return join(id.slice(0, 2), id);
}

export function storedBytes(userId: string): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(size),0) AS total FROM stored_files WHERE uploader_id=? AND purpose='attachment'")
    .get(userId) as { total: number };
  return Number(row.total);
}

export function getStoredFile(id: string): StoredFileRow | undefined {
  return db.prepare('SELECT * FROM stored_files WHERE id=?').get(id) as StoredFileRow | undefined;
}

function assertFits(purpose: StoredFileRow['purpose'], uploaderId: string, size: number): void {
  if (size > env.maxUploadBytes) {
    throw new HttpError(413, `Files are limited to ${Math.round(env.maxUploadBytes / MB)} MB each`);
  }
  // Knowledge-base sources belong to the workspace, so only chat attachments use a personal quota.
  if (purpose === 'attachment' && storedBytes(uploaderId) + size > env.userStorageBytes) {
    throw new HttpError(
      413,
      `This would exceed your ${Math.round(env.userStorageBytes / MB)} MB of file storage. Delete messages with old files to free space.`,
    );
  }
}

export async function storeFile(input: {
  workspaceId: string;
  uploaderId: string;
  purpose: StoredFileRow['purpose'];
  channelId: string | null;
  name: string;
  mime: string;
  declaredSize: number;
  source: Readable;
}): Promise<StoredFileRow> {
  assertFits(input.purpose, input.uploaderId, input.declaredSize);
  mkdirSync(incomingDir, { recursive: true });
  const disk = await statfs(filesDir);
  if (disk.bavail * disk.bsize - input.declaredSize < env.minFreeDiskBytes) {
    throw new HttpError(507, 'The server is low on disk space, so uploads are paused. Tell an admin.');
  }

  const id = newId();
  const incoming = join(incomingDir, id);
  const hash = createHash('sha256');
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > env.maxUploadBytes) {
        done(new HttpError(413, `Files are limited to ${Math.round(env.maxUploadBytes / MB)} MB each`));
        return;
      }
      hash.update(chunk);
      done(null, chunk);
    },
  });

  try {
    await pipeline(input.source, meter, createWriteStream(incoming, { mode: 0o600 }));
    if (!size) throw new HttpError(400, 'File is empty');
    // Checked again because other uploads may have finished while this one was streaming.
    assertFits(input.purpose, input.uploaderId, size);
    mkdirSync(join(filesDir, id.slice(0, 2)), { recursive: true });
    renameSync(incoming, join(filesDir, storedFilePath(id)));
  } catch (error) {
    removeFromDisk(incoming);
    throw error;
  }

  const name =
    Buffer.from(input.name)
      .toString()
      .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
      .trim()
      .slice(0, 200) || 'file';
  db.prepare(
    `INSERT INTO stored_files
      (id,workspace_id,uploader_id,purpose,channel_id,name,mime,size,sha256,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.workspaceId,
    input.uploaderId,
    input.purpose,
    input.channelId,
    name,
    input.mime.toLowerCase().slice(0, 120),
    size,
    hash.digest('hex'),
    now(),
  );
  return getStoredFile(id)!;
}

/** Returns an upload the user may attach now: their own, for this purpose and place, and not used yet. */
export function claimableFile(
  id: string,
  owner: { workspaceId: string; uploaderId: string; purpose: StoredFileRow['purpose']; channelId: string | null },
): StoredFileRow {
  const file = getStoredFile(id);
  if (
    !file ||
    file.workspace_id !== owner.workspaceId ||
    file.uploader_id !== owner.uploaderId ||
    file.purpose !== owner.purpose ||
    file.channel_id !== owner.channelId ||
    file.attached_at
  ) {
    throw new HttpError(400, 'That upload is invalid or has expired. Attach the file again.');
  }
  return file;
}

export function markFileAttached(id: string): void {
  db.prepare('UPDATE stored_files SET attached_at=? WHERE id=?').run(now(), id);
}

function removeFromDisk(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    console.warn('[accord] could not delete stored file:', (error as Error).message);
    return false;
  }
}

/**
 * Deletes every stored file that no live message, knowledge-base document or course pack refers to. All deletion
 * paths (messages, retention, documents, workspaces) rely on this instead of tracking files themselves.
 * Uploads that were never attached are kept for a day. Files on disk without a database row are left
 * alone, so restoring an older backup cannot destroy newer files.
 */
export function sweepStoredFiles(): number {
  const rows = db
    .prepare(
      `SELECT f.id FROM stored_files f
       WHERE NOT EXISTS (SELECT 1 FROM message_attachments a JOIN messages m ON m.id=a.message_id
                         WHERE a.file_id=f.id AND m.deleted_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM kb_documents d WHERE d.file_id=f.id)
         AND NOT EXISTS (SELECT 1 FROM study_assets s WHERE s.file_id=f.id)
         AND (f.attached_at IS NOT NULL OR f.created_at < ?
              OR NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id=f.workspace_id))`,
    )
    .all(now() - UNATTACHED_TTL_MS) as { id: string }[];
  const forget = db.prepare('DELETE FROM stored_files WHERE id=?');
  let removed = 0;
  for (const { id } of rows) {
    if (!removeFromDisk(join(filesDir, storedFilePath(id)))) continue;
    forget.run(id);
    removed += 1;
  }
  return removed;
}

function removeAbandonedUploads(): void {
  mkdirSync(incomingDir, { recursive: true });
  for (const name of readdirSync(incomingDir)) {
    const path = join(incomingDir, name);
    try {
      if (statSync(path).mtimeMs < now() - UNATTACHED_TTL_MS) removeFromDisk(path);
    } catch {
      // finished or removed while we were looking
    }
  }
}

let scheduled = false;

export function startFileCleanupScheduler(): void {
  if (scheduled) return;
  scheduled = true;
  const tick = () => {
    try {
      removeAbandonedUploads();
      const removed = sweepStoredFiles();
      if (removed) console.log(`[accord] removed ${removed} unused files`);
    } catch (error) {
      console.warn('[accord] file cleanup failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
