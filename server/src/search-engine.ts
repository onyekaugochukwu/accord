// Runs inside the search thread with its own read-only connection. It must not import db.js, which
// would open a second writable connection and run the schema setup again.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { ftsQuery, subjectTerms, type ChunkMeta, type RetrievalChunk, type SearchOptions } from './search-text.js';
import { safeJson } from './util.js';
import { VectorIndex } from './vector-index.js';

interface JoinedChunkRow {
  id: number;
  document_id: string;
  text: string;
  meta: string;
  title: string;
  source_url: string | null;
  source_type: string;
  tags: string;
  file_id: string | null;
}

function scopesMatch(docTags: string[], scopes: string[]): boolean {
  if (!scopes.length) return true;
  return docTags.some((tag) => scopes.includes(tag));
}

// CROSS JOIN pins SQLite's join order so the FTS match runs once and drives the query.
// With a plain JOIN the planner walks every chunk in the workspace and probes FTS for each.
// The inner query checks the workspace through its index alone, so only the best rows are read in full.
export const KEYWORD_SEARCH_SQL = `
  SELECT c.id, c.document_id, c.text, c.meta,
         d.title, d.source_url, d.source_type, d.tags, d.file_id
  FROM (
    SELECT w.id, bm25(kb_chunks_fts) AS keyword_rank
    FROM kb_chunks_fts
    CROSS JOIN kb_chunks w INDEXED BY idx_kb_chunks_workspace ON w.id = kb_chunks_fts.rowid
    WHERE kb_chunks_fts MATCH ? AND w.workspace_id = ?
    ORDER BY keyword_rank
    LIMIT 100
  ) best
  CROSS JOIN kb_chunks c ON c.id = best.id
  CROSS JOIN kb_documents d ON d.id = c.document_id
  ORDER BY best.keyword_rank`;

export class SearchEngine {
  readonly vectors: VectorIndex;
  private readonly keyword: StatementSync;
  private readonly chunk: StatementSync;
  private readonly documents: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    this.vectors = new VectorIndex(db);
    this.keyword = db.prepare(KEYWORD_SEARCH_SQL);
    this.chunk = db.prepare(
      `SELECT c.id, c.document_id, c.text, c.meta, d.title, d.source_url, d.source_type, d.tags, d.file_id
       FROM kb_chunks c JOIN kb_documents d ON d.id = c.document_id WHERE c.id = ?`,
    );
    this.documents = db.prepare('SELECT id, tags FROM kb_documents WHERE workspace_id=?');
  }

  /** Loads the vectors ahead of the first search. */
  load(): void {
    this.atOneMoment(() => this.vectors.synchronize());
  }

  search(options: SearchOptions): RetrievalChunk[] {
    return this.atOneMoment(() => {
      this.vectors.synchronize();
      return this.find(options);
    });
  }

  /** One read transaction, so vectors, keywords, and text all come from the same state of the database. */
  private atOneMoment<T>(work: () => T): T {
    this.db.exec('BEGIN');
    try {
      return work();
    } finally {
      this.db.exec('COMMIT');
    }
  }

  /**
   * Of these chunks, the ones that contain at least half of the question's subject. Rare words count
   * for more, and a word found nowhere counts most: "chemistry exam" must not match "history exam".
   */
  private aboutTheSubject(question: string, chunkIds: number[]): Set<number> {
    const { total } = this.db.prepare('SELECT COUNT(*) AS total FROM kb_chunks').get() as { total: number };
    const uses = this.db.prepare('SELECT rowid AS id FROM kb_chunks_fts WHERE kb_chunks_fts MATCH ?');
    const covered = new Map(chunkIds.map((id) => [id, 0]));
    let whole = 0;
    for (const term of subjectTerms(question)) {
      const rows = uses.all(`"${term}"`) as { id: number }[];
      const weight = Math.log(1 + total / Math.max(rows.length, 0.5));
      whole += weight;
      for (const { id } of rows) {
        const sum = covered.get(id);
        if (sum !== undefined) covered.set(id, sum + weight);
      }
    }
    return new Set(whole ? chunkIds.filter((id) => covered.get(id)! >= whole / 2) : []);
  }

  private documentsInScope(workspaceId: string, scopes: string[]): Set<string> {
    const rows = this.documents.all(workspaceId) as { id: string; tags: string }[];
    return new Set(rows.filter((row) => scopesMatch(safeJson<string[]>(row.tags, []), scopes)).map((row) => row.id));
  }

  private find(options: SearchOptions): RetrievalChunk[] {
    const { workspaceId, question, scopes = [], queryEmbedding, topK = 8 } = options;
    const keywordScores = new Map<number, { rank: number; row: JoinedChunkRow }>();
    const vectorScores = new Map<number, { rank: number; similarity: number }>();

    const fts = ftsQuery(question);
    if (fts) {
      try {
        const rows = this.keyword.all(fts, workspaceId) as unknown as JoinedChunkRow[];
        let rank = 0;
        for (const row of rows) {
          if (!scopesMatch(safeJson<string[]>(row.tags, []), scopes)) continue;
          rank += 1;
          keywordScores.set(row.id, { rank, row });
        }
      } catch (error) {
        console.warn('[accord] keyword search failed:', (error as Error).message);
      }
    }

    if (options.relevantOnly) {
      const relevant = this.aboutTheSubject(question, [...keywordScores.keys()]);
      for (const id of keywordScores.keys()) if (!relevant.has(id)) keywordScores.delete(id);
    }

    if (queryEmbedding && queryEmbedding.length > 0 && !options.relevantOnly) {
      this.vectors.nearest({
        workspaceId,
        query: queryEmbedding,
        documents: scopes.length ? this.documentsInScope(workspaceId, scopes) : null,
        limit: 100,
        above: 0.02,
      }).forEach((match, index) => {
        vectorScores.set(match.chunkId, { rank: index + 1, similarity: match.similarity });
      });
    }

    const fused = new Map<number, { score: number; vector?: number; keyword?: number }>();
    const K = 60;
    for (const [id, entry] of keywordScores) {
      fused.set(id, { score: 0.9 / (K + entry.rank), keyword: entry.rank });
    }
    for (const [id, entry] of vectorScores) {
      const current = fused.get(id) ?? { score: 0 };
      current.score += 1 / (K + entry.rank);
      current.vector = entry.similarity;
      fused.set(id, current);
    }

    return [...fused]
      .sort(([, a], [, b]) => b.score - a.score)
      .slice(0, topK)
      .flatMap(([id, entry]) => {
        const row = keywordScores.get(id)?.row ?? (this.chunk.get(id) as JoinedChunkRow | undefined);
        if (!row) return [];
        return {
          chunkId: row.id,
          documentId: row.document_id,
          title: row.title,
          sourceUrl: row.source_url,
          sourceType: row.source_type,
          tags: safeJson<string[]>(row.tags, []),
          hasFile: Boolean(row.file_id),
          text: row.text,
          meta: safeJson<ChunkMeta>(row.meta, {}),
          score: entry.score,
          vectorScore: entry.vector,
          keywordRank: entry.keyword,
        };
      });
  }
}
