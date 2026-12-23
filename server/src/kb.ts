import { db } from './db.js';
import { embedTexts, type ProviderConfig } from './ai/providers.js';
import { markFileAttached, sweepStoredFiles } from './files.js';
import { splitText } from './search.js';
import { HttpError, newId, normalizeTags, now, safeJson } from './util.js';
import { scheduleBackfill } from './embedding-backfill.js';
const workspaceIdOf = (documentId: string) => (db.prepare('SELECT workspace_id FROM kb_documents WHERE id=?').get(documentId) as { workspace_id: string }).workspace_id;


export interface KbChunkInput {
  text: string;
  meta?: Record<string, unknown>;
}

export interface CreateKbDocumentInput {
  workspaceId: string;
  createdBy: string;
  title: string;
  sourceType: string;
  sourceUrl?: string | null;
  tags?: string[];
  chunks: KbChunkInput[];
  fileId?: string | null;
}

export interface KbDocumentRow {
  id: string;
  workspace_id: string;
  title: string;
  source_type: string;
  source_url: string | null;
  tags: string;
  created_by: string | null;
  created_at: number;
  updated_at: number | null;
  version: number;
  sync_enabled: number;
  sync_interval_hours: number;
  last_synced_at: number | null;
  chunk_count: number;
  file_id: string | null;
}

const MAX_CHUNKS = 600;
const MAX_CHUNK_CHARS = 8000;
const MAX_TOTAL_CHARS = 6_000_000;

export async function createKbDocument(
  input: CreateKbDocumentInput,
  embeddingConfig: ProviderConfig | null,
): Promise<{ id: string; chunkCount: number; embedded: number; warning?: string }> {
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new HttpError(400, 'Document title is required');

  const cleaned = input.chunks
    .map((chunk) => ({ text: String(chunk.text ?? '').trim(), meta: chunk.meta ?? {} }))
    .filter((chunk) => chunk.text.length > 0);

  if (!cleaned.length) throw new HttpError(400, 'No text content was provided');
  if (cleaned.length > MAX_CHUNKS) {
    throw new HttpError(400, `Too many chunks (max ${MAX_CHUNKS}). Split the document into smaller sources.`);
  }
  let totalChars = 0;
  for (const chunk of cleaned) {
    if (chunk.text.length > MAX_CHUNK_CHARS) {
      throw new HttpError(400, `A chunk exceeds ${MAX_CHUNK_CHARS} characters`);
    }
    totalChars += chunk.text.length;
  }
  if (totalChars > MAX_TOTAL_CHARS) throw new HttpError(413, 'Document text is too large');

  const tags = normalizeTags(input.tags);
  const id = newId();

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO kb_documents
        (id,workspace_id,title,source_type,source_url,tags,created_by,created_at,updated_at,version,chunk_count,file_id)
       VALUES (?,?,?,?,?,?,?,?,?,1,0,?)`,
    ).run(
      id,
      input.workspaceId,
      title,
      input.sourceType.slice(0, 40),
      input.sourceUrl ?? null,
      JSON.stringify(tags),
      input.createdBy,
      now(),
      now(),
      input.fileId ?? null,
    );
    if (input.fileId) markFileAttached(input.fileId);

    const insertChunk = db.prepare(
      `INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim,embedding_model)
       VALUES (?,?,?,?,?,NULL,NULL,NULL)`,
    );
    cleaned.forEach((chunk, index) => {
      insertChunk.run(id, input.workspaceId, index, chunk.text, JSON.stringify(chunk.meta));
    });
    db.prepare('UPDATE kb_documents SET chunk_count=? WHERE id=?').run(cleaned.length, id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  let embedded = 0;
  let warning: string | undefined;
  if (embeddingConfig?.provider === 'builtin') {
    scheduleBackfill(workspaceIdOf(id));    // the built-in model runs on this server's CPU: don't make the upload wait
  } else if (embeddingConfig?.model) {
    try {
      const batchSize = 32;
      const update = db.prepare(
        'UPDATE kb_chunks SET embedding=?, dim=?, embedding_model=? WHERE id=?',
      );
      for (let start = 0; start < cleaned.length; start += batchSize) {
        const batch = cleaned.slice(start, start + batchSize);
        const vectors = await embedTexts(embeddingConfig, batch.map((chunk) => chunk.text));
        const rows = db
          .prepare('SELECT id FROM kb_chunks WHERE document_id=? ORDER BY ord LIMIT ? OFFSET ?')
          .all(id, batch.length, start) as { id: number }[];
        rows.forEach((row, index) => {
          const vector = vectors[index];
          if (!vector) return;
          update.run(
            Buffer.from(new Float32Array(vector).buffer),
            vector.length,
            embeddingConfig.model,
            row.id,
          );
          embedded += 1;
        });
      }
    } catch (error) {
      warning = `Text saved, but embedding failed: ${(error as Error).message}`;
    }
  } else {
    warning = 'Text saved without embeddings — configure an embedding provider to enable semantic search.';
  }

  return { id, chunkCount: cleaned.length, embedded, warning };
}

export async function addTextToKb(
  input: Omit<CreateKbDocumentInput, 'chunks'> & { text: string },
  embeddingConfig: ProviderConfig | null,
) {
  const chunks = splitText(input.text).map((text) => ({ text }));
  return createKbDocument({ ...input, chunks }, embeddingConfig);
}

export function listKbDocuments(workspaceId: string) {
  const rows = db
    .prepare(
      `SELECT d.*, u.name AS created_by_name,
              (SELECT COUNT(*) FROM kb_chunks c WHERE c.document_id=d.id AND c.embedding IS NOT NULL) AS embedded_count
       FROM kb_documents d LEFT JOIN users u ON u.id=d.created_by
       WHERE d.workspace_id=? ORDER BY d.created_at DESC`,
    )
    .all(workspaceId) as unknown as (KbDocumentRow & { created_by_name: string | null; embedded_count: number })[];
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    tags: safeJson<string[]>(row.tags, []),
    createdBy: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: Number(row.version) || 1,
    syncEnabled: Boolean(row.sync_enabled),
    syncIntervalHours: Number(row.sync_interval_hours) || 24,
    lastSyncedAt: row.last_synced_at,
    chunkCount: row.chunk_count,
    hasFile: Boolean(row.file_id),
    embeddedCount: Number(row.embedded_count) || 0,
  }));
}

export function deleteKbDocument(workspaceId: string, documentId: string): boolean {
  const result = db
    .prepare('DELETE FROM kb_documents WHERE id=? AND workspace_id=?')
    .run(documentId, workspaceId);
  sweepStoredFiles();
  return result.changes > 0;
}

export async function addApprovedAnswerToKb(options: {
  workspaceId: string;
  userId: string;
  question: string;
  answer: string;
  tags: string[];
  embeddingConfig: ProviderConfig | null;
  sourceMessageId: string;
}) {
  return addTextToKb(
    {
      workspaceId: options.workspaceId,
      createdBy: options.userId,
      title: `Approved answer: ${options.question.replace(/\s+/g, ' ').slice(0, 100)}`,
      sourceType: 'approved_answer',
      tags: options.tags,
      text: `Question: ${options.question}\n\nApproved answer: ${options.answer}`,
    },
    options.embeddingConfig,
  );
}
