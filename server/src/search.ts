import { db } from './db.js';
import { blobToVector, cosineSimilarity, safeJson } from './util.js';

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
  embedding: Uint8Array | null;
  dim: number | null;
  title: string;
  source_url: string | null;
  source_type: string;
  tags: string;
  file_id: string | null;
  keyword_rank?: number;
}

function scopesMatch(docTags: string[], scopes: string[]): boolean {
  if (!scopes.length) return true;
  return docTags.some((tag) => scopes.includes(tag));
}

// CROSS JOIN pins SQLite's join order so the FTS match runs once and drives the query.
// With a plain JOIN the planner walks every chunk in the workspace and probes FTS for each.
export const KEYWORD_SEARCH_SQL = `
  SELECT c.id, c.document_id, c.text, c.meta, c.embedding, c.dim,
  d.title, d.source_url, d.source_type, d.tags, d.file_id,
  bm25(kb_chunks_fts) AS keyword_rank
  FROM kb_chunks_fts
  CROSS JOIN kb_chunks c ON c.id = kb_chunks_fts.rowid
  CROSS JOIN kb_documents d ON d.id = c.document_id
  WHERE kb_chunks_fts MATCH ? AND c.workspace_id = ?
  ORDER BY keyword_rank
  LIMIT 100`;

export function hybridSearch(options: {
  workspaceId: string;
  question: string;
  scopes?: string[];
  queryEmbedding?: Float32Array | null;
  topK?: number;
}): RetrievalChunk[] {
  const { workspaceId, question, scopes = [], queryEmbedding, topK = 8 } = options;
  const keywordScores = new Map<number, { rank: number; row: JoinedChunkRow }>();
  const vectorScores = new Map<number, { rank: number; distance: number; row: JoinedChunkRow }>();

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
    const rows = db
      .prepare(
        `SELECT c.id, c.document_id, c.text, c.meta, c.embedding, c.dim,
                d.title, d.source_url, d.source_type, d.tags, d.file_id
         FROM kb_chunks c
         JOIN kb_documents d ON d.id = c.document_id
         WHERE c.workspace_id = ? AND c.embedding IS NOT NULL AND c.dim = ?`,
      )
      .all(workspaceId, queryEmbedding.length) as unknown as JoinedChunkRow[];

    const scored: { row: JoinedChunkRow; distance: number }[] = [];
    for (const row of rows) {
      if (!row.embedding) continue;
      if (!scopesMatch(safeJson<string[]>(row.tags, []), scopes)) continue;
      const distance = cosineSimilarity(queryEmbedding, blobToVector(row.embedding));
      if (distance > 0.02) scored.push({ row, distance });
    }
    scored.sort((a, b) => b.distance - a.distance);
    scored.slice(0, 100).forEach((item, index) => {
      vectorScores.set(item.row.id, { rank: index + 1, distance: item.distance, row: item.row });
    });
  }

  const fused = new Map<number, { score: number; row: JoinedChunkRow; vector?: number; keyword?: number }>();
  const K = 60;
  for (const [id, entry] of keywordScores) {
    const current = fused.get(id) ?? { score: 0, row: entry.row };
    current.score += 0.9 / (K + entry.rank);
    current.keyword = entry.rank;
    fused.set(id, current);
  }
  for (const [id, entry] of vectorScores) {
    const current = fused.get(id) ?? { score: 0, row: entry.row };
    current.score += 1 / (K + entry.rank);
    current.vector = entry.distance;
    fused.set(id, current);
  }

  return [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((entry) => ({
      chunkId: entry.row.id,
      documentId: entry.row.document_id,
      title: entry.row.title,
      sourceUrl: entry.row.source_url,
      sourceType: entry.row.source_type,
      tags: safeJson<string[]>(entry.row.tags, []),
      hasFile: Boolean(entry.row.file_id),
      text: entry.row.text,
      meta: safeJson<ChunkMeta>(entry.row.meta, {}),
      score: entry.score,
      vectorScore: entry.vector,
      keywordRank: entry.keyword,
    }));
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
