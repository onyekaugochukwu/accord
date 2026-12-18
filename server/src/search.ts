import { db } from './db.js';
import { safeJson } from './util.js';
import { nearestChunks } from './vector-index.js';

export interface ChunkMeta {
  page?: number;
  start?: number;
  end?: number;
  [key: string]: unknown;
}

export interface RetrievalChunk {
  chunkId: number;
  documentId: string;
  title: string;
  sourceUrl: string | null;
  sourceType: string;
  tags: string[];
  hasFile: boolean;
  text: string;
  meta: ChunkMeta;
  score: number;
  vectorScore?: number;
  keywordRank?: number;
}

export function splitText(text: string, maxChars = 1200, overlap = 150): string[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = '';
  };

  const pushLong = (paragraph: string) => {
    const sentences = paragraph.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        flush();
        for (let i = 0; i < sentence.length; i += maxChars - overlap) {
          chunks.push(sentence.slice(i, i + maxChars).trim());
        }
        continue;
      }
      if (current.length + sentence.length + 1 > maxChars) {
        const tail = current.slice(Math.max(0, current.length - overlap));
        flush();
        current = tail ? `${tail} ${sentence}` : sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
  };

  for (const paragraph of clean.split(/\n{2,}/)) {
    if (paragraph.length > maxChars) {
      flush();
      pushLong(paragraph);
    } else if (current.length + paragraph.length + 2 > maxChars) {
      const tail = current.slice(Math.max(0, current.length - overlap));
      flush();
      current = tail ? `${tail}\n${paragraph}` : paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  flush();
  return chunks.filter((c) => c.trim().length > 0);
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'had', 'her', 'was', 'one',
  'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see',
  'two', 'who', 'boy', 'did', 'she', 'use', 'way', 'what', 'when', 'where', 'which', 'while', 'with',
  'this', 'that', 'these', 'those', 'from', 'have', 'will', 'your', 'about', 'into', 'than', 'then',
  'them', 'they', 'were', 'been', 'being', 'does', 'doing', 'would', 'could', 'should', 'there',
  'their', 'here', 'also', 'just', 'some', 'such', 'only', 'very', 'more', 'most', 'other',
]);

export function ftsTerms(question: string): string[] {
  const tokens = question.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    if (STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 14) break;
  }
  return out;
}

export function ftsQuery(question: string): string | null {
  const terms = ftsTerms(question);
  if (!terms.length) return null;
  return terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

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

function documentsInScope(workspaceId: string, scopes: string[]): Set<string> {
  const rows = db.prepare('SELECT id, tags FROM kb_documents WHERE workspace_id=?').all(workspaceId) as {
    id: string;
    tags: string;
  }[];
  return new Set(rows.filter((row) => scopesMatch(safeJson<string[]>(row.tags, []), scopes)).map((row) => row.id));
}

function chunkRow(id: number): JoinedChunkRow | undefined {
  return db
    .prepare(
      `SELECT c.id, c.document_id, c.text, c.meta, d.title, d.source_url, d.source_type, d.tags, d.file_id
       FROM kb_chunks c JOIN kb_documents d ON d.id = c.document_id WHERE c.id = ?`,
    )
    .get(id) as JoinedChunkRow | undefined;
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

export function hybridSearch(options: {
  workspaceId: string;
  question: string;
  scopes?: string[];
  queryEmbedding?: Float32Array | null;
  topK?: number;
}): RetrievalChunk[] {
  const { workspaceId, question, scopes = [], queryEmbedding, topK = 8 } = options;
  const keywordScores = new Map<number, { rank: number; row: JoinedChunkRow }>();
  const vectorScores = new Map<number, { rank: number; similarity: number }>();

  const fts = ftsQuery(question);
  if (fts) {
    try {
      const rows = db
        .prepare(KEYWORD_SEARCH_SQL)
        .all(fts, workspaceId) as unknown as JoinedChunkRow[];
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

  if (queryEmbedding && queryEmbedding.length > 0) {
    nearestChunks({
      workspaceId,
      query: queryEmbedding,
      documents: scopes.length ? documentsInScope(workspaceId, scopes) : null,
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
      const row = keywordScores.get(id)?.row ?? chunkRow(id);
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

export function formatTimestamp(seconds?: number): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export function citationLabel(chunk: RetrievalChunk): string {
  const where: string[] = [chunk.title];
  if (chunk.meta.page) where.push(`page ${chunk.meta.page}`);
  if (chunk.meta.start !== undefined) where.push(`@ ${formatTimestamp(chunk.meta.start)}`);
  // Recording links can carry a passcode, and this label goes into AI prompts, so only web pages show theirs.
  if (chunk.sourceUrl && chunk.sourceType === 'url') where.push(chunk.sourceUrl);
  return where.join(' · ');
}
