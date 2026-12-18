import type { DatabaseSync, StatementSync } from 'node:sqlite';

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

export interface VectorMatch {
  chunkId: number;
  similarity: number;
}

const partitionKey = (workspaceId: string, dim: number) => `${dim}:${workspaceId}`;

/**
 * Follows kb_chunks through the kb_vector_changes log, which triggers in db.ts fill in the same
 * transaction as each change. Call `synchronize` and `nearest` inside one read transaction.
 */
export class VectorIndex {
  private readonly partitions = new Map<string, Partition>();
  private readonly locations = new Map<number, { key: string; slot: number }>();
  private readonly selectBatch: StatementSync;
  private readonly selectChanged: StatementSync;
  private readonly selectLastChange: StatementSync;
  private loaded = false;
  /** Number of the newest change already applied. */
  appliedThrough = 0;

  constructor(db: DatabaseSync) {
    this.selectBatch = db.prepare(
      `SELECT id, workspace_id, document_id, embedding, dim FROM kb_chunks
       WHERE id > ? AND embedding IS NOT NULL ORDER BY id LIMIT ${LOAD_BATCH}`,
    );
    this.selectChanged = db.prepare(
      `SELECT v.seq, v.chunk_id, c.id, c.workspace_id, c.document_id, c.embedding, c.dim
       FROM kb_vector_changes v LEFT JOIN kb_chunks c ON c.id=v.chunk_id AND c.embedding IS NOT NULL
       WHERE v.seq > ? ORDER BY v.seq LIMIT ${LOAD_BATCH}`,
    );
    this.selectLastChange = db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM kb_vector_changes');
  }

  synchronize(): void {
    if (!this.loaded) this.load();
    for (;;) {
      const rows = this.selectChanged.all(this.appliedThrough) as unknown as (Partial<VectorRow> & {
        seq: number;
        chunk_id: number;
      })[];
      if (!rows.length) return;
      for (const row of rows) {
        if (row.id) this.put(row as VectorRow);
        else this.drop(row.chunk_id);
      }
      this.appliedThrough = rows.at(-1)!.seq;
    }
  }

  private load(): void {
    this.partitions.clear();
    this.locations.clear();
    this.appliedThrough = (this.selectLastChange.get() as { seq: number }).seq;
    let through = 0;
    for (;;) {
      const rows = this.selectBatch.all(through) as unknown as VectorRow[];
      for (const row of rows) this.put(row);
      if (rows.length < LOAD_BATCH) break;
      through = rows.at(-1)!.id;
    }
    this.loaded = true;
  }

  private drop(chunkId: number): void {
    const location = this.locations.get(chunkId);
    if (!location) return;
    const partition = this.partitions.get(location.key)!;
    const moved = partition.remove(location.slot);
    if (moved !== null) this.locations.get(moved)!.slot = location.slot;
    if (!partition.chunkIds.length) this.partitions.delete(location.key);
    this.locations.delete(chunkId);
  }

  private put(row: VectorRow): void {
    this.drop(row.id);
    const dim = Number(row.dim);
    if (!dim || row.embedding.byteLength !== dim * 4) return;
    const key = partitionKey(row.workspace_id, dim);
    let partition = this.partitions.get(key);
    if (!partition) this.partitions.set(key, (partition = new Partition(dim)));
    this.locations.set(row.id, { key, slot: partition.add(row.id, row.document_id, row.embedding) });
  }

  /** The chunks most similar to `query`, best first. `documents` limits the search when given. */
  nearest(options: {
    workspaceId: string;
    query: Float32Array;
    documents: Set<string> | null;
    limit: number;
    above: number;
  }): VectorMatch[] {
    const dim = options.query.length;
    const partition = this.partitions.get(partitionKey(options.workspaceId, dim));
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
}
