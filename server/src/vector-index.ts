import { db } from './db.js';

// Keeps knowledge-base vectors in memory so a search does not reread them all from SQLite.
// Every vector is scaled to length 1, which makes cosine similarity a plain dot product.

const BLOCK = 1024;
const LOAD_BATCH = 500;

/** All vectors of one workspace and size, packed into fixed blocks so growing never copies them. */
class Partition {
  readonly blocks: Float32Array[] = [];
  readonly chunkIds: number[] = [];
  readonly documentIds: string[] = [];

  constructor(readonly dim: number) {}

  private vector(slot: number): Float32Array {
    const start = (slot % BLOCK) * this.dim;
    return this.blocks[Math.floor(slot / BLOCK)]!.subarray(start, start + this.dim);
  }

  add(chunkId: number, documentId: string, embedding: Uint8Array): number {
    const slot = this.chunkIds.length;
    if (slot % BLOCK === 0) this.blocks.push(new Float32Array(BLOCK * this.dim));
    const vector = this.vector(slot);
    new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength).set(embedding);
    normalize(vector);
    this.chunkIds.push(chunkId);
    this.documentIds.push(documentId);
    return slot;
  }

  /** Fills the gap with the last vector and returns the chunk that moved into `slot`, if any. */
  remove(slot: number): number | null {
    const last = this.chunkIds.length - 1;
    const movedId = this.chunkIds.pop()!;
    const movedDocument = this.documentIds.pop()!;
    if (slot !== last) {
      this.vector(slot).set(this.vector(last));
      this.chunkIds[slot] = movedId;
      this.documentIds[slot] = movedDocument;
    }
    if (last % BLOCK === 0) this.blocks.pop();
    return slot === last ? null : movedId;
  }
}

function normalize(vector: Float32Array): void {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) sum += vector[i]! * vector[i]!;
  if (!(sum > 0)) return;
  const scale = 1 / Math.sqrt(sum);
  for (let i = 0; i < vector.length; i += 1) vector[i]! *= scale;
}

// This loop is the whole cost of a search. Four running sums let the processor overlap the work.
function dot(query: Float32Array, block: Float32Array, start: number): number {
  const whole = query.length - (query.length % 4);
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  for (let i = 0; i < whole; i += 4) {
    a += query[i]! * block[start + i]!;
    b += query[i + 1]! * block[start + i + 1]!;
    c += query[i + 2]! * block[start + i + 2]!;
    d += query[i + 3]! * block[start + i + 3]!;
  }
  for (let i = whole; i < query.length; i += 1) a += query[i]! * block[start + i]!;
  return a + b + c + d;
}

interface VectorRow {
  id: number;
  workspace_id: string;
  document_id: string;
  embedding: Uint8Array;
  dim: number;
}

const partitions = new Map<string, Partition>();
const locations = new Map<number, { key: string; slot: number }>();
let loadedThrough = 0;
let loaded = false;

// Temporary triggers note every change, whichever code makes it, including cascading deletes. They
// belong to this connection, so a transaction that rolls back also takes back its notes.
db.exec(`
  CREATE TEMP TABLE IF NOT EXISTS kb_vector_changes (chunk_id INTEGER PRIMARY KEY);
  CREATE TEMP TRIGGER IF NOT EXISTS kb_vector_insert AFTER INSERT ON main.kb_chunks
    WHEN new.embedding IS NOT NULL
    BEGIN INSERT OR IGNORE INTO kb_vector_changes VALUES (new.id); END;
  CREATE TEMP TRIGGER IF NOT EXISTS kb_vector_update
    AFTER UPDATE OF embedding, dim, document_id, workspace_id ON main.kb_chunks
    BEGIN INSERT OR IGNORE INTO kb_vector_changes VALUES (new.id); END;
  CREATE TEMP TRIGGER IF NOT EXISTS kb_vector_delete AFTER DELETE ON main.kb_chunks
    WHEN old.embedding IS NOT NULL
    BEGIN INSERT OR IGNORE INTO kb_vector_changes VALUES (old.id); END;
`);

const selectBatch = db.prepare(
  `SELECT id, workspace_id, document_id, embedding, dim FROM kb_chunks
   WHERE id > ? AND embedding IS NOT NULL ORDER BY id LIMIT ${LOAD_BATCH}`,
);
const selectChanged = db.prepare(
  `SELECT v.chunk_id, c.id, c.workspace_id, c.document_id, c.embedding, c.dim
   FROM kb_vector_changes v LEFT JOIN kb_chunks c ON c.id=v.chunk_id AND c.embedding IS NOT NULL
   ORDER BY v.chunk_id LIMIT ${LOAD_BATCH}`,
);
const forgetChanges = db.prepare('DELETE FROM kb_vector_changes WHERE chunk_id <= ?');

const partitionKey = (workspaceId: string, dim: number) => `${dim}:${workspaceId}`;

function drop(chunkId: number): void {
  const location = locations.get(chunkId);
  if (!location) return;
  const partition = partitions.get(location.key)!;
  const moved = partition.remove(location.slot);
  if (moved !== null) locations.get(moved)!.slot = location.slot;
  if (!partition.chunkIds.length) partitions.delete(location.key);
  locations.delete(chunkId);
}

function put(row: VectorRow): void {
  drop(row.id);
  const dim = Number(row.dim);
  if (!dim || row.embedding.byteLength !== dim * 4) return;
  const key = partitionKey(row.workspace_id, dim);
  let partition = partitions.get(key);
  if (!partition) partitions.set(key, (partition = new Partition(dim)));
  locations.set(row.id, { key, slot: partition.add(row.id, row.document_id, row.embedding) });
}

function loadBatch(): void {
  const rows = selectBatch.all(loadedThrough) as unknown as VectorRow[];
  for (const row of rows) put(row);
  if (rows.length) loadedThrough = rows.at(-1)!.id;
  if (rows.length < LOAD_BATCH) loaded = true;
}

function synchronize(): void {
  while (!loaded) loadBatch();
  for (;;) {
    const rows = selectChanged.all() as unknown as (Partial<VectorRow> & { chunk_id: number })[];
    if (!rows.length) return;
    for (const row of rows) {
      if (row.id) put(row as VectorRow);
      else drop(row.chunk_id);
    }
    forgetChanges.run(rows.at(-1)!.chunk_id);
  }
}

/** Loads the vectors at startup in small steps, so the server keeps answering meanwhile. */
export function warmVectorIndex(): void {
  const step = () => {
    if (loaded) return;
    try {
      loadBatch();
    } catch (error) {
      // The first search loads whatever is left and reports the problem if it persists.
      console.warn('[accord] could not preload vectors:', (error as Error).message);
      return;
    }
    setImmediate(step);
  };
  setImmediate(step);
}

export interface VectorMatch {
  chunkId: number;
  similarity: number;
}

/** The chunks most similar to `query`, best first. `documents` limits the search when given. */
export function nearestChunks(options: {
  workspaceId: string;
  query: Float32Array;
  documents: Set<string> | null;
  limit: number;
  above: number;
}): VectorMatch[] {
  synchronize();
  const dim = options.query.length;
  const partition = partitions.get(partitionKey(options.workspaceId, dim));
  if (!partition) return [];
  const query = Float32Array.from(options.query);
  normalize(query);

  const matches: VectorMatch[] = [];
  for (let slot = 0; slot < partition.chunkIds.length; slot += 1) {
    if (options.documents && !options.documents.has(partition.documentIds[slot]!)) continue;
    const block = partition.blocks[Math.floor(slot / BLOCK)]!;
    const similarity = dot(query, block, (slot % BLOCK) * dim);
    if (similarity > options.above) matches.push({ chunkId: partition.chunkIds[slot]!, similarity });
  }
  return matches.sort((x, y) => y.similarity - x.similarity || x.chunkId - y.chunkId).slice(0, options.limit);
}
