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

export const STOPWORDS = new Set([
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

// Words people use to ask, which say nothing about the subject.
const ASKING_WORDS = new Set([
  'is', 'in', 'to', 'do', 'my', 'me', 'it', 'we', 'be', 'an', 'as', 'at', 'by', 'if', 'of', 'on', 'or', 'so', 'up',
  'us', 'no', 'am', 'go', 'hi', 'im', 'hello', 'hey', 'please', 'thanks', 'thank', 'help', 'question', 'questions',
  'anyone', 'someone', 'everyone', 'know', 'tell', 'explain', 'understand', 'understanding', 'confused', 'stuck',
  'struggling', 'need', 'want', 'trying', 'really', 'why', 'like', 'mean', 'means', 'work', 'works', 'exactly',
]);

/** The words of a question that say what it is about. */
export function subjectTerms(question: string): string[] {
  return ftsTerms(question).filter((term) => !ASKING_WORDS.has(term));
}

export function ftsQuery(question: string): string | null {
  const terms = ftsTerms(question);
  if (!terms.length) return null;
  return terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

export interface SearchOptions {
  workspaceId: string;
  question: string;
  scopes?: string[];
  queryEmbedding?: Float32Array | null;
  topK?: number;
  /** Keep only chunks that contain most of what the question is about. Uses keywords alone. */
  relevantOnly?: boolean;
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
