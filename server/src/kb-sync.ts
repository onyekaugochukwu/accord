import { allWorkspaces, db } from './db.js';
import { fetchPage } from './kb-web.js';
import { splitText } from './search.js';
import { embedTexts, getProviderConfig } from './ai/providers.js';
import { audit } from './audit.js';
import { HttpError, now } from './util.js';
import { scheduleBackfill } from './embedding-backfill.js';

export async function syncUrlDocument(documentId: string, workspaceId: string) {
  const document = db
    .prepare(
      "SELECT id,title,source_url FROM kb_documents WHERE id=? AND workspace_id=? AND source_type='url'",
    )
    .get(documentId, workspaceId) as { id: string; title: string; source_url: string | null } | undefined;
  if (!document?.source_url) throw new HttpError(404, 'URL document not found');

  const page = await fetchPage(document.source_url);
  const chunks = splitText(page.text);
  if (!chunks.length) throw new HttpError(422, 'No readable text was found at that URL');

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM kb_chunks WHERE document_id=?').run(documentId);
    const insert = db.prepare(
      `INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim,embedding_model)
       VALUES (?,?,?,?,?,NULL,NULL,NULL)`,
    );
    chunks.forEach((chunk, index) => {
      insert.run(documentId, workspaceId, index, chunk, '{}');
    });
    db.prepare(
      `UPDATE kb_documents SET chunk_count=?, version=version+1, updated_at=?, last_synced_at=?
       WHERE id=?`,
    ).run(chunks.length, now(), now(), documentId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  let embedded = 0;
  let warning: string | undefined;
  const embeddingConfig = getProviderConfig(workspaceId, 'embedding');
  if (embeddingConfig?.provider === 'builtin') {
    scheduleBackfill(workspaceId);
  } else if (embeddingConfig?.model) {
    try {
      const rows = db
        .prepare('SELECT id,text FROM kb_chunks WHERE document_id=? ORDER BY ord')
        .all(documentId) as unknown as { id: number; text: string }[];
      const update = db.prepare(
        'UPDATE kb_chunks SET embedding=?, dim=?, embedding_model=? WHERE id=?',
      );
      const batchSize = 32;
      for (let start = 0; start < rows.length; start += batchSize) {
        const batch = rows.slice(start, start + batchSize);
        const vectors = await embedTexts(embeddingConfig, batch.map((row) => row.text));
        batch.forEach((row, index) => {
          const vector = vectors[index];
          if (!vector) return;
          update.run(Buffer.from(new Float32Array(vector).buffer), vector.length, embeddingConfig.model, row.id);
          embedded += 1;
        });
      }
    } catch (error) {
      warning = `Text synced, but embedding failed: ${(error as Error).message}`;
    }
  }

  return { chunks: chunks.length, embedded, warning, title: page.title };
}

let started = false;

export function startKbSyncScheduler(): void {
  if (started) return;
  started = true;
  const tick = async () => {
    for (const workspace of allWorkspaces()) {
      const docs = db
        .prepare(
          `SELECT id, sync_interval_hours, last_synced_at FROM kb_documents
           WHERE workspace_id=? AND source_type='url' AND sync_enabled=1 AND source_url IS NOT NULL`,
        )
        .all(workspace.id) as unknown as {
        id: string;
        sync_interval_hours: number;
        last_synced_at: number | null;
      }[];
      for (const document of docs) {
        if (
          document.last_synced_at &&
          now() - document.last_synced_at < document.sync_interval_hours * 60 * 60 * 1000
        ) {
          continue;
        }
        try {
          await syncUrlDocument(document.id, workspace.id);
          audit({
            workspaceId: workspace.id,
            action: 'kb.sync_auto',
            targetType: 'kb_document',
            targetId: document.id,
          });
        } catch (error) {
          console.warn('[accord] KB sync failed:', (error as Error).message);
        }
      }
    }
  };
  setTimeout(() => void tick(), 60_000).unref();
  setInterval(() => void tick(), 60 * 60_000).unref();
}
