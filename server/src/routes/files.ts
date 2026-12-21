import { Router, type Response } from 'express';
import { requireAuth } from '../auth.js';
import { canAccessChannel } from '../access.js';
import { db, getChannel } from '../db.js';
import { env } from '../env.js';
import { filesDir, getStoredFile, storedBytes, storedFilePath, storeFile, type StoredFileRow } from '../files.js';
import { asyncHandler, channelFor, param } from '../http.js';
import { HttpError } from '../util.js';

export const filesRouter = Router();

// Everything else downloads: HTML or SVG shown inline would run with the viewer's session.
const INLINE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

filesRouter.get('/files/limits', requireAuth, (req, res) => {
  res.json({
    maxFileBytes: env.maxUploadBytes,
    quotaBytes: env.userStorageBytes,
    usedBytes: storedBytes((req as import('../auth.js').AuthedRequest).user!.id),
  });
});

filesRouter.post(
  '/files',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const purpose = req.query.purpose === 'kb' ? 'kb' : 'attachment';
    if (!req.is('application/octet-stream')) {
      throw new HttpError(415, 'Send the file as application/octet-stream');
    }
    let channelId: string | null = null;
    if (purpose === 'kb') {
      if (user.role !== 'admin') throw new HttpError(403, 'Admins only');
    } else {
      const channel = channelFor(req, String(req.query.channelId ?? ''));
      if (channel.is_announcements && user.role !== 'admin') {
        throw new HttpError(403, 'Only admins can post in an announcement channel');
      }
      channelId = channel.id;
    }
    const file = await storeFile({
      workspaceId: user.workspaceId,
      uploaderId: user.id,
      purpose,
      channelId,
      name: String(req.query.name ?? 'file'),
      mime: String(req.query.mime ?? ''),
      declaredSize: Number(req.headers['content-length']) || 0,
      source: req,
    });
    res.status(201).json({ fileId: file.id, name: file.name, mime: file.mime, size: file.size });
  }),
);

export function sendStoredFile(
  res: Response,
  file: StoredFileRow,
  next: (error?: unknown) => void,
  inline = INLINE_TYPES.has(file.mime),
): void {
  const ascii = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(file.name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  // The app's CSP has object-src 'none', which can stop a browser's built-in PDF viewer.
  if (file.mime === 'application/pdf') res.removeHeader('Content-Security-Policy');
  res.setHeader('Content-Type', inline ? file.mime : 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
  );
  // Browsers may keep a copy but must ask again, so access is re-checked every time.
  res.setHeader('Cache-Control', 'private, no-cache');
  res.sendFile(storedFilePath(file.id), { root: filesDir, cacheControl: false }, (error) => {
    if (!error) return;
    if (res.headersSent) return;
    res.removeHeader('Content-Disposition');
    next(
      (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? new HttpError(404, 'This file is missing from the server')
        : error,
    );
  });
}

filesRouter.get(
  '/files/:id',
  requireAuth,
  asyncHandler(async (req, res, next) => {
    const user = req.user!;
    const file = getStoredFile(param(req, 'id'));
    const channel = file?.channel_id ? getChannel(file.channel_id) : undefined;
    const posted =
      file &&
      db
        .prepare(
          `SELECT 1 FROM message_attachments a JOIN messages m ON m.id=a.message_id
           WHERE a.file_id=? AND m.deleted_at IS NULL`,
        )
        .get(file.id);
    if (
      !file ||
      file.workspace_id !== user.workspaceId ||
      !channel ||
      !posted ||
      !canAccessChannel(channel, user.id)
    ) {
      throw new HttpError(404, 'File not found');
    }
    sendStoredFile(res, file, next);
  }),
);

/** Members may open a source once an answer they can read cites it; reviewers can open any source. */
function canOpenDocument(user: { id: string; canReview: boolean }, workspaceId: string, documentId: string): boolean {
  if (user.canReview) return true;
  const rows = db
    .prepare(
      `SELECT DISTINCT m.channel_id FROM messages m JOIN channels c ON c.id=m.channel_id
       WHERE c.workspace_id=? AND m.kind='ai_answer' AND m.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM json_each(m.metadata,'$.citations') j
                     WHERE json_extract(j.value,'$.documentId')=?)`,
    )
    .all(workspaceId, documentId) as { channel_id: string }[];
  return rows.some((row) => {
    const channel = getChannel(row.channel_id);
    return Boolean(channel && canAccessChannel(channel, user.id));
  });
}

filesRouter.get(
  '/documents/:id/file',
  requireAuth,
  asyncHandler(async (req, res, next) => {
    const user = req.user!;
    const documentId = param(req, 'id');
    const document = db
      .prepare('SELECT file_id FROM kb_documents WHERE id=? AND workspace_id=?')
      .get(documentId, user.workspaceId) as { file_id: string | null } | undefined;
    const file = document?.file_id ? getStoredFile(document.file_id) : undefined;
    if (!file || !canOpenDocument(user, user.workspaceId, documentId)) {
      throw new HttpError(404, 'Document not found');
    }
    sendStoredFile(res, file, next);
  }),
);
