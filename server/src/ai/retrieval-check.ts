/**
 * The retrieval test set: student questions, each with the course document (and pages) its
 * answer should come from. A check runs the same search live answers use and records where the
 * expected source landed. No AI model is involved, so it is quick and free to run after every
 * change to the course material.
 */
import { db } from '../db.js';
import { embedOne, getProviderConfig } from './providers.js';
import { hybridSearch } from '../search.js';
import { newId, now, safeJson } from '../util.js';

/**
 * Where the answer should come from: a document (any of these title phrases), optionally a page
 * range, or a passage that contains a phrase (a lesson's title, in a published course pack).
 */
export interface ExpectedSource {
  document: string[];
  pages?: [number, number];
  passage?: string;
}

export interface RetrievalResult {
  k: number;
  /** 1-based position of the first passage from an expected document, or null if none in the top k. */
  documentRank: number | null;
  /** The same, counting only passages on an expected page (any page, for a source given without pages). */
  pageRank: number | null;
  top: { title: string; page?: number }[];
  checkedAt: number;
}

/** The same number of passages live answers read. */
export const CHECK_K = 8;

export function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.(pdf|pptx?|docx?|txt|md|mp3|mp4|m4a|wav|webm)$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** "phrase" matches whole words of the title; "=phrase" must be the whole title, apart from a leading number. */
export function titleMatches(title: string, patterns: string[]): boolean {
  const t = normalizeTitle(title);
  return patterns.some((raw) => {
    if (raw.startsWith('=')) return t.replace(/^\d+\s+/, '') === normalizeTitle(raw.slice(1));
    const p = normalizeTitle(raw);
    return Boolean(p) && ` ${t} `.includes(` ${p} `);
  });
}

export function cleanExpected(value: unknown): ExpectedSource[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): ExpectedSource | null => {
      const document = (Array.isArray(item?.document) ? item.document : [item?.document])
        .filter((d: unknown): d is string => typeof d === 'string' && d.trim().length > 0)
        .map((d: string) => d.trim().slice(0, 200))
        .slice(0, 6);
      if (!document.length) return null;
      const pages = Array.isArray(item?.pages) && item.pages.length === 2 && item.pages.every((n: unknown) => Number.isInteger(n) && (n as number) > 0)
        ? ([Math.min(item.pages[0], item.pages[1]), Math.max(item.pages[0], item.pages[1])] as [number, number])
        : undefined;
      const passage = typeof item?.passage === 'string' && item.passage.trim() ? item.passage.trim().slice(0, 200) : undefined;
      return { document, ...(pages ? { pages } : {}), ...(passage ? { passage } : {}) };
    })
    .filter((x): x is ExpectedSource => x !== null)
    .slice(0, 6);
}

interface EvalRow {
  id: string;
  question: string;
  tags: string;
  expected_sources: string;
}

export async function checkRetrieval(workspaceId: string, row: EvalRow): Promise<RetrievalResult | null> {
  const expected = cleanExpected(safeJson(row.expected_sources, []));
  if (!expected.length) return null;
  const embedding = getProviderConfig(workspaceId, 'embedding');
  const vector = embedding ? await embedOne(embedding, row.question).catch(() => null) : null;
  const chunks = await hybridSearch({
    workspaceId,
    question: row.question,
    scopes: safeJson<string[]>(row.tags, []),
    queryEmbedding: vector ? new Float32Array(vector) : null,
    topK: CHECK_K,
  });
  let documentRank: number | null = null;
  let pageRank: number | null = null;
  chunks.forEach((chunk, index) => {
    const page = typeof chunk.meta.page === 'number' ? chunk.meta.page : undefined;
    for (const e of expected) {
      if (!titleMatches(chunk.title, e.document)) continue;
      documentRank ??= index + 1;
      // A source with no pages or passage given counts wherever in the document the passage is from.
      const onPage = e.pages
        ? page !== undefined && page >= e.pages[0] && page <= e.pages[1]
        : e.passage
          ? ` ${normalizeTitle(chunk.text)} `.includes(` ${normalizeTitle(e.passage)} `)
          : true;
      if (onPage) pageRank ??= index + 1;
    }
  });
  const result: RetrievalResult = {
    k: CHECK_K,
    documentRank,
    pageRank,
    top: chunks.slice(0, 3).map((c) => ({ title: c.title, page: typeof c.meta.page === 'number' ? c.meta.page : undefined })),
    checkedAt: now(),
  };
  db.prepare('UPDATE ai_evals SET last_retrieval=? WHERE id=?').run(JSON.stringify(result), row.id);
  return result;
}

export interface RetrievalSummary {
  checked: number;
  skipped: number;
  /** Shares (0–100) of checked questions whose expected document was 1st, in the top 3, in the top k. */
  documentAt1: number;
  documentAt3: number;
  documentAtK: number;
  /** Share whose expected page was in the top k. */
  pageAtK: number;
  /** Mean reciprocal rank of the expected document (0–1). Higher is better. */
  mrr: number;
  k: number;
  byNote: { note: string; checked: number; documentAtK: number }[];
  missed: { id: string; question: string; top: RetrievalResult['top'] }[];
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

/** Checks every question with an expected source and keeps the summary for comparison over time. */
export async function checkAllRetrieval(workspaceId: string, userId: string | null, ids?: string[]) {
  const rows = db
    .prepare('SELECT id, question, tags, expected_sources, note FROM ai_evals WHERE workspace_id=? ORDER BY created_at')
    .all(workspaceId) as unknown as (EvalRow & { note: string })[];
  const chosen = ids?.length ? rows.filter((r) => ids.includes(r.id)) : rows;
  const results: { row: EvalRow & { note: string }; result: RetrievalResult }[] = [];
  let skipped = 0;
  for (const row of chosen) {
    const result = await checkRetrieval(workspaceId, row);
    if (result) results.push({ row, result });
    else skipped += 1;
  }
  const n = results.length;
  const at = (limit: number) => results.filter((r) => r.result.documentRank !== null && r.result.documentRank <= limit).length;
  // Group by the note's first part ("Module 7 · p-value" → "Module 7") to see which topics are weak.
  const groups = new Map<string, { checked: number; hit: number }>();
  for (const { row, result } of results) {
    const key = row.note.split('·')[0]!.trim() || 'Other';
    const g = groups.get(key) ?? { checked: 0, hit: 0 };
    g.checked += 1;
    if (result.documentRank !== null) g.hit += 1;
    groups.set(key, g);
  }
  const summary: RetrievalSummary = {
    checked: n,
    skipped,
    documentAt1: pct(at(1), n),
    documentAt3: pct(at(3), n),
    documentAtK: pct(at(CHECK_K), n),
    pageAtK: pct(results.filter((r) => r.result.pageRank !== null).length, n),
    mrr: n ? Math.round((results.reduce((sum, r) => sum + (r.result.documentRank ? 1 / r.result.documentRank : 0), 0) / n) * 1000) / 1000 : 0,
    k: CHECK_K,
    byNote: [...groups.entries()]
      .map(([note, g]) => ({ note, checked: g.checked, documentAtK: pct(g.hit, g.checked) }))
      .sort((a, b) => a.note.localeCompare(b.note, undefined, { numeric: true })),
    missed: results
      .filter((r) => r.result.documentRank === null)
      .map((r) => ({ id: r.row.id, question: r.row.question, top: r.result.top })),
  };
  // A check of a few questions isn't a fair comparison with the whole set, so only full runs are kept.
  if (!ids?.length && n) {
    db.prepare('INSERT INTO ai_eval_batches (id,workspace_id,created_by,summary,created_at) VALUES (?,?,?,?,?)').run(
      newId(),
      workspaceId,
      userId,
      JSON.stringify(summary),
      now(),
    );
  }
  return summary;
}

export function retrievalHistory(workspaceId: string, limit = 10) {
  return (
    db
      .prepare('SELECT summary, created_at FROM ai_eval_batches WHERE workspace_id=? ORDER BY created_at DESC LIMIT ?')
      .all(workspaceId, limit) as { summary: string; created_at: number }[]
  ).map((r) => {
    const s = safeJson<RetrievalSummary | null>(r.summary, null);
    return s ? { at: r.created_at, checked: s.checked, documentAt1: s.documentAt1, documentAt3: s.documentAt3, documentAtK: s.documentAtK, pageAtK: s.pageAtK, mrr: s.mrr } : null;
  }).filter(Boolean);
}
