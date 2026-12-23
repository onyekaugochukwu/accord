// The built-in embedding model: BAAI bge-small-en-v1.5 (English, 384 dimensions, int8 ONNX, about 34 MB),
// run on this server's CPU with onnxruntime. Nothing leaves the server and there is no API key.
//
// The model files are downloaded once, on first use, into DATA_DIR/models (so the Docker image doesn't carry them).
// ACCORD_EMBED_MODEL_DIR points at files placed by hand instead (offline servers, tests);
// ACCORD_EMBED_MODEL_URL changes where they're downloaded from (a mirror).
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../env.js';

export const BUILTIN_MODEL = 'bge-small-en-v1.5';
export const BUILTIN_DIM = 384;
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
const MAX_TOKENS = 512;
const FILES = [
  { name: 'tokenizer.json', remote: 'tokenizer.json', min: 100_000 },
  { name: 'model_quantized.onnx', remote: 'onnx/model_quantized.onnx', min: 10_000_000 },
];

const modelDir = () => process.env.ACCORD_EMBED_MODEL_DIR || join(env.dataDir, 'models', BUILTIN_MODEL);
const modelUrl = () => (process.env.ACCORD_EMBED_MODEL_URL || `https://huggingface.co/Xenova/${BUILTIN_MODEL}/resolve/main`).replace(/\/+$/, '');

export type BuiltinState =
  | { state: 'not-downloaded' }
  | { state: 'downloading'; received: number; total: number | null }
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; error: string };

let status: BuiltinState = { state: 'not-downloaded' };
export const builtinStatus = (): BuiltinState => (status.state === 'not-downloaded' && FILES.every((f) => existsSync(join(modelDir(), f.name))) ? { state: 'ready' } : status);

// ---------- WordPiece tokenizer (BERT uncased), read from the model's tokenizer.json ----------
interface Tok { vocab: Map<string, number>; unk: number; cls: number; sep: number; prefix: string; maxChars: number; special: Map<string, number> }

const isPunct = (cp: number) =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(String.fromCodePoint(cp));
const isCjk = (cp: number) =>
  (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x2a6df) || (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) || (cp >= 0x2b820 && cp <= 0x2ceaf) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x2f800 && cp <= 0x2fa1f);

/** BertNormalizer (clean text, CJK spacing, lowercase, strip accents) then BertPreTokenizer (whitespace and punctuation). */
export function basicTokens(text: string): string[] {
  let s = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0 || cp === 0xfffd || (/\p{C}/u.test(ch) && ch !== '\t' && ch !== '\n' && ch !== '\r')) continue;
    if (/\s/u.test(ch)) s += ' ';
    else if (isCjk(cp)) s += ` ${ch} `;
    else s += ch;
  }
  s = s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  const out: string[] = [];
  for (const word of s.split(' ')) {
    if (!word) continue;
    let cur = '';
    for (const ch of word) {
      if (isPunct(ch.codePointAt(0)!)) { if (cur) out.push(cur); out.push(ch); cur = ''; } else cur += ch;
    }
    if (cur) out.push(cur);
  }
  return out;
}

function wordPiece(tok: Tok, word: string): number[] {
  const chars = [...word];
  if (chars.length > tok.maxChars) return [tok.unk];
  const ids: number[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = chars.length, found = -1;
    while (start < end) {
      const piece = (start > 0 ? tok.prefix : '') + chars.slice(start, end).join('');
      const id = tok.vocab.get(piece);
      if (id !== undefined) { found = id; break; }
      end--;
    }
    if (found < 0) return [tok.unk];
    ids.push(found);
    start = end;
  }
  return ids;
}

export function encode(tok: Tok, text: string): number[] {
  const ids: number[] = [];
  // special tokens written in the text ("[SEP]") stay whole, as in the reference tokenizer
  const parts = tok.special.size ? text.split(new RegExp(`(${[...tok.special.keys()].map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`)) : [text];
  for (const part of parts) {
    const sp = tok.special.get(part);
    if (sp !== undefined) ids.push(sp);
    else for (const w of basicTokens(part)) ids.push(...wordPiece(tok, w));
    if (ids.length >= MAX_TOKENS - 2) break;
  }
  return [tok.cls, ...ids.slice(0, MAX_TOKENS - 2), tok.sep];
}

export function loadTokenizer(path: string): Tok {
  const json = JSON.parse(readFileSync(path, 'utf8')) as { model: { vocab: Record<string, number>; unk_token?: string; continuing_subword_prefix?: string; max_input_chars_per_word?: number }; added_tokens?: { id: number; content: string; special?: boolean }[] };
  const vocab = new Map(Object.entries(json.model.vocab));
  const id = (t: string) => { const v = vocab.get(t); if (v === undefined) throw new Error(`tokenizer has no ${t}`); return v; };
  return { vocab, unk: id(json.model.unk_token || '[UNK]'), cls: id('[CLS]'), sep: id('[SEP]'), prefix: json.model.continuing_subword_prefix ?? '##', maxChars: json.model.max_input_chars_per_word ?? 100,
    special: new Map((json.added_tokens ?? []).filter((t) => t.special).map((t) => [t.content, t.id])) };
}

// ---------- download ----------
let downloading: Promise<void> | null = null;
async function ensureFiles(): Promise<string> {
  const dir = modelDir();
  if (FILES.every((f) => existsSync(join(dir, f.name)))) return dir;
  if (process.env.ACCORD_EMBED_MODEL_DIR) throw new Error(`model files not found in ${dir}`);
  downloading ??= (async () => {
    mkdirSync(dir, { recursive: true });
    for (const f of FILES) {
      const dest = join(dir, f.name);
      if (existsSync(dest)) continue;
      const res = await fetch(`${modelUrl()}/${f.remote}`, { signal: AbortSignal.timeout(15 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`could not download ${f.name}: HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length')) || null;
      status = { state: 'downloading', received: 0, total };
      const part = `${dest}.part`;
      const body = Readable.fromWeb(res.body as never);
      body.on('data', (c: Buffer) => { if (status.state === 'downloading') status.received += c.length; });
      await pipeline(body, createWriteStream(part));
      if (statSync(part).size < f.min) { rmSync(part, { force: true }); throw new Error(`${f.name} downloaded incompletely`); }
      renameSync(part, dest);
    }
  })().finally(() => { downloading = null; });
  await downloading;
  return dir;
}

// ---------- inference ----------
type Ort = typeof import('onnxruntime-node');
let loaded: Promise<{ ort: Ort; session: import('onnxruntime-node').InferenceSession; tok: Tok }> | null = null;
function model() {
  loaded ??= (async () => {
    try {
      const dir = await ensureFiles();
      status = { state: 'loading' };
      const ort = await import('onnxruntime-node');
      const threads = Math.max(1, Math.min(4, Number(process.env.ACCORD_EMBED_THREADS) || 2));
      const session = await ort.InferenceSession.create(join(dir, 'model_quantized.onnx'), { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all' });
      const tok = loadTokenizer(join(dir, 'tokenizer.json'));
      status = { state: 'ready' };
      return { ort, session, tok };
    } catch (error) {
      status = { state: 'error', error: (error as Error).message };
      loaded = null;
      throw error;
    }
  })();
  return loaded;
}

// One batch at a time: embedding is CPU work, and queueing keeps searches from piling up behind uploads.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => undefined); return p; };

/** Vectors (length 1) for passages, or for search questions with `query: true`. */
export async function builtinEmbed(texts: string[], { query = false } = {}): Promise<number[][]> {
  if (!texts.length) return [];
  const { ort, session, tok } = await model();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16).map((t) => encode(tok, query ? QUERY_PREFIX + t : t));
    out.push(...(await serial(async () => {
      const len = Math.max(...batch.map((b) => b.length));
      const ids = new BigInt64Array(batch.length * len), mask = new BigInt64Array(batch.length * len);
      batch.forEach((b, r) => b.forEach((id, c) => { ids[r * len + c] = BigInt(id); mask[r * len + c] = 1n; }));
      const shape = [batch.length, len];
      const feeds: Record<string, import('onnxruntime-node').Tensor> = {
        input_ids: new ort.Tensor('int64', ids, shape),
        attention_mask: new ort.Tensor('int64', mask, shape),
      };
      if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(batch.length * len), shape);
      const result = await session.run(feeds);
      const hidden = result[session.outputNames[0]!]!;
      const dim = hidden.dims[2]!, data = hidden.data as Float32Array;
      // bge uses the [CLS] vector, scaled to length 1
      return batch.map((_, r) => {
        const v = Array.from(data.subarray(r * len * dim, r * len * dim + dim));
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      });
    })));
  }
  return out;
}
