// Fills in embeddings in the background: chunks added while the built-in model handles uploads, chunks
// added before an embedding model was chosen, and chunks embedded by a different model (after switching).
// One batch at a time, so search and chat stay responsive while it runs.
import { db } from './db.js';
import { embedTexts, getProviderConfig } from './ai/providers.js';
import { builtinStatus } from './ai/local-embed.js';

const BATCH = 16;
const RETRY_MS = 10 * 60_000;

interface Run { running: boolean; again: boolean; error: string | null; retry: NodeJS.Timeout | null }
const runs = new Map<string, Run>();
const runOf = (ws: string): Run => {
  let r = runs.get(ws);
  if (!r) { r = { running: false, again: false, error: null, retry: null }; runs.set(ws, r); }
  return r;
};

/** Start (or queue another pass of) the background embedding for a workspace. */
export function scheduleBackfill(workspaceId: string): void {
  const r = runOf(workspaceId);
  if (r.retry) { clearTimeout(r.retry); r.retry = null; }
  if (r.running) { r.again = true; return; }
  r.running = true;
  void pass(workspaceId).finally(() => {
    r.running = false;
    if (r.again) { r.again = false; scheduleBackfill(workspaceId); }
  });
}

async function pass(workspaceId: string): Promise<void> {
  const r = runOf(workspaceId);
  const update = db.prepare('UPDATE kb_chunks SET embedding=?, dim=?, embedding_model=? WHERE id=?');
  for (;;) {
    const config = getProviderConfig(workspaceId, 'embedding');
    if (!config?.model) { r.error = null; return; }
    const rows = db
      .prepare(
        `SELECT id, text FROM kb_chunks WHERE workspace_id=? AND (embedding IS NULL OR embedding_model IS NOT ?)
         ORDER BY id LIMIT ${BATCH}`,
      )
      .all(workspaceId, config.model) as unknown as { id: number; text: string }[];
    if (!rows.length) { r.error = null; return; }
    try {
      const vectors = await embedTexts(config, rows.map((row) => row.text));
      // the model may have changed while this batch ran: only store vectors from the current one
      if (getProviderConfig(workspaceId, 'embedding')?.model !== config.model) continue;
      rows.forEach((row, i) => {
        const v = vectors[i];
        if (v?.length) update.run(Buffer.from(new Float32Array(v).buffer), v.length, config.model, row.id);
      });
    } catch (error) {
      r.error = (error as Error).message;
      console.warn('[accord] background embedding paused:', r.error);
      r.retry = setTimeout(() => { r.retry = null; scheduleBackfill(workspaceId); }, RETRY_MS);
      r.retry.unref?.();
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** For the settings page: how much of the knowledge base the current model has embedded. */
export function embeddingStatus(workspaceId: string) {
  const config = getProviderConfig(workspaceId, 'embedding');
  const { total } = db.prepare('SELECT COUNT(*) AS total FROM kb_chunks WHERE workspace_id=?').get(workspaceId) as { total: number };
  const done = config?.model
    ? (db.prepare('SELECT COUNT(*) AS n FROM kb_chunks WHERE workspace_id=? AND embedding IS NOT NULL AND embedding_model=?').get(workspaceId, config.model) as { n: number }).n
    : 0;
  const r = runOf(workspaceId);
  return {
    provider: config?.provider ?? 'off',
    model: config?.model ?? null,
    total,
    embedded: done,
    running: r.running,
    error: r.error,
    builtin: config?.provider === 'builtin' ? builtinStatus() : null,
  };
}
