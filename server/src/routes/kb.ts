import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth, requireReviewer } from '../auth.js';
import { db, getWorkspace } from '../db.js';
import { addTextToKb, createKbDocument, deleteKbDocument, listKbDocuments } from '../kb.js';
import { asyncHandler, param, parse } from '../http.js';
import { embedOne, embedTexts, getProviderConfig } from '../ai/providers.js';
import { audit } from '../audit.js';
import { fetchPage } from '../kb-web.js';
import { claimableFile } from '../files.js';
import { syncUrlDocument } from '../kb-sync.js';
import { citationLabel, hybridSearch } from '../search.js';
import { HttpError, normalizeTags, snippet, now } from '../util.js';
import { scheduleBackfill } from '../embedding-backfill.js';

export const kbRouter = Router();
kbRouter.use(requireAuth, requireReviewer);

kbRouter.get('/documents', (_req, res) => {
  const workspace = getWorkspace()!;
  const documents = listKbDocuments(workspace.id);
  const tags = new Set<string>();
  for (const doc of documents) for (const tag of doc.tags) tags.add(tag);
  res.json({ documents, tags: [...tags].sort() });
});

const chunkSchema = z.object({
  text: z.string().min(1).max(8000),
  page: z.number().int().positive().optional(),
  start: z.number().nonnegative().optional(),
  end: z.number().nonnegative().optional(),
});

const documentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  sourceType: z.enum(['text', 'pdf', 'transcript', 'audio', 'video', 'url']).default('text'),
  sourceUrl: z
    .string()
    .max(2000)
    .regex(/^https?:\/\//i, 'The link must start with https:// or http://')
    .optional(),
  tags: z.array(z.string()).max(12).optional(),
  text: z.string().max(3_000_000).optional(),
  chunks: z.array(chunkSchema).max(600).optional(),
  fileId: z.string().uuid().optional(),
});

kbRouter.post(
  '/documents',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const admin = (req as any).user as { id: string };
    const workspace = getWorkspace()!;
    const input = parse(documentSchema, req.body);
    const embeddingConfig = getProviderConfig(workspace.id, 'embedding');

    let result;
    if (input.text) {
      result = await addTextToKb(
        {
          workspaceId: workspace.id,
          createdBy: admin.id,
          title: input.title,
          sourceType: input.sourceType,
          sourceUrl: input.sourceUrl ?? null,
          tags: normalizeTags(input.tags ?? []),
          text: input.text,
        },
        embeddingConfig,
      );
    } else if (input.chunks?.length) {
      const chunks = input.chunks.map((chunk) => ({
        text: chunk.text,
        meta: {
          ...(chunk.page ? { page: chunk.page } : {}),
          ...(chunk.start !== undefined ? { start: chunk.start } : {}),
          ...(chunk.end !== undefined ? { end: chunk.end } : {}),
        },
      }));
      if (input.fileId) {
        if (input.sourceType !== 'pdf') throw new HttpError(400, 'Only PDF sources can keep their original file');
        claimableFile(input.fileId, {
          workspaceId: workspace.id,
          uploaderId: admin.id,
          purpose: 'kb',
          channelId: null,
        });
      }
      result = await createKbDocument(
        {
          workspaceId: workspace.id,
          createdBy: admin.id,
          title: input.title,
          sourceType: input.sourceType,
          sourceUrl: input.sourceUrl ?? null,
          tags: normalizeTags(input.tags ?? []),
          chunks,
          fileId: input.fileId,
        },
        embeddingConfig,
      );
    } else {
      throw new HttpError(400, 'Provide text or extracted chunks');
    }

    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'kb.add',
      targetType: 'kb_document',
      targetId: result.id,
      detail: { title: input.title, sourceType: input.sourceType, tags: input.tags ?? [] },
    });
    res.status(201).json(result);
  }),
);

const urlSchema = z.object({
  url: z.string().url('Enter a valid URL').max(2000),
  title: z.string().max(200).optional(),
  tags: z.array(z.string()).max(12).optional(),
  syncEnabled: z.boolean().optional(),
  syncIntervalHours: z.number().int().min(1).max(720).optional(),
});

kbRouter.post(
  '/url',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const admin = (req as any).user as { id: string };
    const workspace = getWorkspace()!;
    const input = parse(urlSchema, req.body);
    const page = await fetchPage(input.url);
    const embeddingConfig = getProviderConfig(workspace.id, 'embedding');
    const result = await addTextToKb(
      {
        workspaceId: workspace.id,
        createdBy: admin.id,
        title: input.title?.trim() || page.title,
        sourceType: 'url',
        sourceUrl: input.url,
        tags: normalizeTags(input.tags ?? []),
        text: page.text,
      },
      embeddingConfig,
    );
    if (input.syncEnabled) {
      db.prepare(
        'UPDATE kb_documents SET sync_enabled=1, sync_interval_hours=?, last_synced_at=? WHERE id=?',
      ).run(input.syncIntervalHours ?? 24, now(), result.id);
    }
    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'kb.add_url',
      targetType: 'kb_document',
      targetId: result.id,
      detail: { url: input.url, syncEnabled: Boolean(input.syncEnabled) },
    });
    res.status(201).json({ ...result, title: input.title?.trim() || page.title });
  }),
);

const searchSchema = z.object({
  query: z.string().trim().min(1).max(2000),
  scopes: z.array(z.string()).max(12).optional(),
});

kbRouter.post(
  '/search',
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const input = parse(searchSchema, req.body);
    const embeddingConfig = getProviderConfig(workspace.id, 'embedding');
    let embedding: Float32Array | null = null;
    if (embeddingConfig) {
      const vector = await embedOne(embeddingConfig, input.query);
      if (vector) embedding = new Float32Array(vector);
    }
    const found = await hybridSearch({
      workspaceId: workspace.id,
      question: input.query,
      scopes: normalizeTags(input.scopes ?? []),
      queryEmbedding: embedding,
      topK: 10,
    });
    const results = found.map((chunk, index) => ({
      label: `S${index + 1}`,
      documentId: chunk.documentId,
      title: chunk.title,
      sourceUrl: chunk.sourceUrl,
      sourceType: chunk.sourceType,
      page: chunk.meta.page,
      start: chunk.meta.start,
      end: chunk.meta.end,
      excerpt: snippet(chunk.text, 400),
      score: Number(chunk.score.toFixed(6)),
      vectorScore: chunk.vectorScore !== undefined ? Number(chunk.vectorScore.toFixed(4)) : null,
      keywordRank: chunk.keywordRank ?? null,
      citation: citationLabel(chunk),
      tags: chunk.tags,
    }));
    res.json({ results, semantic: Boolean(embedding) });
  }),
);

const syncConfigSchema = z.object({
  syncEnabled: z.boolean(),
  syncIntervalHours: z.number().int().min(1).max(720).optional(),
});

kbRouter.patch('/documents/:id/sync', requireAdmin, (req, res) => {
  const workspace = getWorkspace()!;
  const admin = (req as any).user as { id: string };
  const input = parse(syncConfigSchema, req.body);
  const document = db
    .prepare("SELECT source_url FROM kb_documents WHERE id=? AND workspace_id=? AND source_type='url'")
    .get(param(req, 'id'), workspace.id) as { source_url: string | null } | undefined;
  if (!document?.source_url) throw new HttpError(404, 'URL document not found');
  db.prepare(
    'UPDATE kb_documents SET sync_enabled=?, sync_interval_hours=? WHERE id=?',
  ).run(input.syncEnabled ? 1 : 0, input.syncIntervalHours ?? 24, param(req, 'id'));
  audit({
    workspaceId: workspace.id,
    actorId: admin.id,
    action: 'kb.sync_config',
    targetType: 'kb_document',
    targetId: param(req, 'id'),
    detail: { enabled: input.syncEnabled, hours: input.syncIntervalHours ?? 24 },
  });
  res.json({ ok: true });
});

kbRouter.post(
  '/documents/:id/sync',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const workspace = getWorkspace()!;
    const admin = (req as any).user as { id: string };
    const result = await syncUrlDocument(param(req, 'id'), workspace.id);
    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'kb.sync',
      targetType: 'kb_document',
      targetId: param(req, 'id'),
      detail: { chunks: result.chunks, embedded: result.embedded },
    });
    res.json(result);
  }),
);

kbRouter.post(
  '/documents/:id/reindex',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const admin = (req as any).user as { id: string };
    const workspace = getWorkspace()!;
    const documentId = param(req, 'id');
    const document = db
      .prepare('SELECT * FROM kb_documents WHERE id=? AND workspace_id=?')
      .get(documentId, workspace.id) as { id: string; title: string } | undefined;
    if (!document) throw new HttpError(404, 'Document not found');
    const chunks = db
      .prepare('SELECT id,text FROM kb_chunks WHERE document_id=? ORDER BY ord')
      .all(documentId) as unknown as { id: number; text: string }[];
    if (!chunks.length) throw new HttpError(400, 'This document has no chunks');
    const embeddingConfig = getProviderConfig(workspace.id, 'embedding');
    if (!embeddingConfig?.model) {
      throw new HttpError(400, 'Configure an embedding provider before re-indexing');
    }
    if (embeddingConfig.provider === 'builtin') {
      db.prepare('UPDATE kb_chunks SET embedding=NULL, dim=NULL, embedding_model=NULL WHERE document_id=?').run(documentId);
      scheduleBackfill(workspace.id);
      audit({ workspaceId: workspace.id, actorId: admin.id, action: 'kb.reindex', targetType: 'kb_document', targetId: documentId, detail: { chunks: chunks.length, model: embeddingConfig.model, background: true } });
      res.json({ ok: true, embedded: 0, queued: chunks.length });
      return;
    }
    const batchSize = 32;
    const update = db.prepare(
      'UPDATE kb_chunks SET embedding=?, dim=?, embedding_model=? WHERE id=?',
    );
    let embedded = 0;
    for (let start = 0; start < chunks.length; start += batchSize) {
      const batch = chunks.slice(start, start + batchSize);
      const vectors = await embedTexts(embeddingConfig, batch.map((chunk) => chunk.text));
      batch.forEach((chunk, index) => {
        const vector = vectors[index];
        if (!vector) return;
        update.run(
          Buffer.from(new Float32Array(vector).buffer),
          vector.length,
          embeddingConfig.model,
          chunk.id,
        );
        embedded += 1;
      });
    }
    db.prepare('UPDATE kb_documents SET version=version+1, updated_at=? WHERE id=?').run(
      now(),
      documentId,
    );
    audit({
      workspaceId: workspace.id,
      actorId: admin.id,
      action: 'kb.reindex',
      targetType: 'kb_document',
      targetId: documentId,
      detail: { chunks: embedded, model: embeddingConfig.model },
    });
    res.json({ ok: true, embedded, version: (db.prepare('SELECT version FROM kb_documents WHERE id=?').get(documentId) as { version: number }).version });
  }),
);

kbRouter.delete('/documents/:id', requireAdmin, (req, res) => {
  const workspace = getWorkspace()!;
  const deleted = deleteKbDocument(workspace.id, param(req, 'id'));
  if (!deleted) throw new HttpError(404, 'Document not found');
  audit({
    workspaceId: workspace.id,
    actorId: (req as any).user.id,
    action: 'kb.delete',
    targetType: 'kb_document',
    targetId: param(req, 'id'),
  });
  res.json({ ok: true });
});
