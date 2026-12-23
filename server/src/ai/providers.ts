import { createHash } from 'node:crypto';
import { db } from '../db.js';
import { decryptSecret, encryptSecret } from '../crypto.js';
import { HttpError, estimateTokens, now, safeJson } from '../util.js';
import { BUILTIN_MODEL, builtinEmbed } from './local-embed.js';

export type ProviderKind = 'chat' | 'chat_fallback' | 'embedding' | 'search';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
  provider: string;
}

export interface ProviderConfig {
  workspaceId: string;
  kind: ProviderKind;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  extra: Record<string, unknown>;
}

interface ProviderRow {
  workspace_id: string;
  kind: string;
  provider: string;
  base_url: string;
  model: string;
  api_key_enc: string | null;
  extra: string;
  updated_at: number;
}

export const PROVIDERS = [
  'openai',
  'anthropic',
  'deepseek',
  'openrouter',
  'groq',
  'together',
  'mistral',
  'ollama',
  'lmstudio',
  'vllm',
  'custom',
  'mock',
  'builtin',
  'off',
  'tavily',
  'brave',
  'searxng',
] as const;

/**
 * Embeddings a workspace uses until an admin chooses: the built-in model when ACCORD_DEFAULT_EMBEDDINGS=builtin
 * (set in the Docker image), otherwise none (keyword search only).
 */
export const defaultEmbeddings = (): 'builtin' | 'off' => (process.env.ACCORD_DEFAULT_EMBEDDINGS === 'builtin' ? 'builtin' : 'off');

const builtinConfig = (workspaceId: string): ProviderConfig => ({
  workspaceId, kind: 'embedding', provider: 'builtin', baseUrl: '', model: BUILTIN_MODEL, apiKey: '', extra: {},
});

export function getProviderConfig(workspaceId: string, kind: ProviderKind): ProviderConfig | null {
  const row = db
    .prepare('SELECT * FROM provider_configs WHERE workspace_id=? AND kind=?')
    .get(workspaceId, kind) as ProviderRow | undefined;
  if (kind === 'embedding') {
    const choice = row?.provider ?? defaultEmbeddings();
    if (choice === 'off') return null;
    if (choice === 'builtin') return builtinConfig(workspaceId);
  }
  if (!row) return null;
  return {
    workspaceId,
    kind,
    provider: row.provider,
    baseUrl: row.base_url.replace(/\/+$/, ''),
    model: row.model,
    apiKey: decryptSecret(row.api_key_enc),
    extra: safeJson<Record<string, unknown>>(row.extra, {}),
  };
}

export function providerSummary(workspaceId: string, kind: ProviderKind) {
  const row = db
    .prepare('SELECT * FROM provider_configs WHERE workspace_id=? AND kind=?')
    .get(workspaceId, kind) as ProviderRow | undefined;
  if (!row && kind === 'embedding' && defaultEmbeddings() === 'builtin') {
    return { kind, provider: 'builtin', baseUrl: '', model: BUILTIN_MODEL, hasKey: false, extra: {}, updatedAt: null, isDefault: true };
  }
  if (!row) return null;
  return {
    kind,
    provider: row.provider,
    baseUrl: row.base_url,
    model: row.model,
    hasKey: Boolean(row.api_key_enc),
    extra: safeJson<Record<string, unknown>>(row.extra, {}),
    updatedAt: row.updated_at,
  };
}

export function saveProviderConfig(
  workspaceId: string,
  kind: ProviderKind,
  input: { provider: string; baseUrl: string; model: string; apiKey?: string; extra?: Record<string, unknown> },
) {
  if (!PROVIDERS.includes(input.provider as (typeof PROVIDERS)[number])) {
    throw new HttpError(400, `Unknown provider: ${input.provider}`);
  }
  const existing = db
    .prepare('SELECT api_key_enc FROM provider_configs WHERE workspace_id=? AND kind=?')
    .get(workspaceId, kind) as { api_key_enc: string | null } | undefined;

  let keyEnc = existing?.api_key_enc ?? null;
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    keyEnc = encryptSecret(input.apiKey.trim());
  } else if (input.apiKey === '') {
    keyEnc = null;
  }

  const baseUrl = (input.baseUrl || '').trim().replace(/\/+$/, '');
  const model = (input.model || '').trim();
  const extra = input.extra ?? {};

  db.prepare(
    `INSERT INTO provider_configs (workspace_id,kind,provider,base_url,model,api_key_enc,extra,updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(workspace_id,kind) DO UPDATE SET
       provider=excluded.provider, base_url=excluded.base_url, model=excluded.model,
       api_key_enc=excluded.api_key_enc, extra=excluded.extra, updated_at=excluded.updated_at`,
  ).run(workspaceId, kind, input.provider, baseUrl, model, keyEnc, JSON.stringify(extra), now());

  return providerSummary(workspaceId, kind);
}

function chatUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path}`;
}

function withTimeout(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

async function readError(res: Response): Promise<string> {
  const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
  return text || res.statusText;
}

export async function listModels(config: {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model?: string;
}): Promise<string[]> {
  if (config.provider === 'mock') {
    return ['mock-chat', 'mock-embed-256'];
  }
  if (config.provider === 'builtin') return [BUILTIN_MODEL];
  if (config.provider === 'off') return [];
  if (!config.baseUrl) throw new HttpError(400, 'Base URL is required');

  if (config.provider === 'anthropic') {
    const base = config.baseUrl.replace(/\/+$/, '');
    const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
    const res = await fetch(url, {
      headers: {
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: withTimeout(20_000),
    });
    if (!res.ok) throw new HttpError(502, `Provider error ${res.status}: ${await readError(res)}`);
    const data = (await res.json()) as { data?: { id: string }[] };
    return (data.data ?? []).map((m) => m.id);
  }

  const res = await fetch(chatUrl(config.baseUrl, '/models'), {
    headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {},
    signal: withTimeout(20_000),
  });
  if (!res.ok) throw new HttpError(502, `Provider error ${res.status}: ${await readError(res)}`);
  const data = (await res.json()) as { data?: { id?: string }[]; models?: { name?: string; id?: string }[] };
  const ids = (data.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id));
  if (ids.length) return ids;
  return (data.models ?? []).map((m) => m.name || m.id || '').filter(Boolean);
}

export async function testProvider(
  kind: ProviderKind,
  config: { provider: string; baseUrl: string; model: string; apiKey: string; extra?: Record<string, unknown> },
): Promise<{ models: string[]; embeddingDim?: number; results?: number }> {
  if (kind === 'search') {
    const { webSearch } = await import('./websearch.js');
    const results = await webSearch(
      {
        workspaceId: '',
        kind: 'search',
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: '',
        apiKey: config.apiKey,
        extra: { ...(config.extra ?? {}), enabled: true, topK: 3 },
      },
      'accord connection test',
    );
    return { models: [], results: results.length };
  }

  if (kind === 'embedding' && config.provider === 'off') return { models: [] };
  if (kind === 'embedding' && config.provider === 'builtin') {
    const [vector] = await builtinEmbed(['connection test']);
    return { models: [BUILTIN_MODEL], embeddingDim: vector?.length };
  }
  const models = await listModels(config);
  if (kind === 'embedding' && config.provider !== 'mock') {
    if (!config.model) throw new HttpError(400, 'Embedding model is required');
    const vectors = await embedTexts(
      {
        workspaceId: '',
        kind: 'embedding',
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        extra: config.extra ?? {},
      },
      ['connection test'],
    );
    return { models, embeddingDim: vectors[0]?.length };
  }
  if (kind === 'embedding' && config.provider === 'mock') {
    return { models, embeddingDim: 256 };
  }
  return { models };
}

export async function chatCompleteWithFallback(
  primary: ProviderConfig,
  fallback: ProviderConfig | null,
  system: string,
  messages: ChatMessage[],
  maxTokens = 1200,
): Promise<ChatResult & { failedOver: boolean }> {
  try {
    const result = await chatComplete(primary, system, messages, maxTokens);
    return { ...result, failedOver: false };
  } catch (error) {
    if (!fallback?.model || (fallback.provider !== 'mock' && !fallback.baseUrl)) throw error;
    console.warn('[accord] primary chat provider failed, using fallback:', (error as Error).message);
    const result = await chatComplete(fallback, system, messages, maxTokens);
    return { ...result, failedOver: true };
  }
}

export async function chatComplete(
  config: ProviderConfig,
  system: string,
  messages: ChatMessage[],
  maxTokens = 1200,
): Promise<ChatResult> {
  if (config.provider === 'mock') {
    const question = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const text = /summar/i.test(system)
      ? `**Demo summary** — a real chat provider would summarize the thread here.\n\n` +
        `• Main topic: ${question.slice(0, 180)}\n` +
        `• Decisions and action items would be listed as concise bullets.\n` +
        `• Mock mode is active; configure a chat provider for real summaries.`
      : `**Demo draft** — this is a mock AI response used to exercise the approval workflow.\n\n` +
        `I can see the question: "${question.slice(0, 240)}". With a real provider configured, ` +
        `Accord would synthesize an answer from the cited knowledge-base passages and web results here [S1].\n\n` +
        `Approve, edit, or reject this draft. No answer is ever sent automatically.`;
    return {
      text,
      tokensIn: estimateTokens(system + question),
      tokensOut: estimateTokens(text),
      model: 'mock-chat',
      provider: 'mock',
    };
  }

  if (!config.baseUrl) throw new HttpError(400, 'Chat provider base URL is not configured');

  if (config.provider === 'anthropic') {
    const base = config.baseUrl.replace(/\/+$/, '');
    const url = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: maxTokens,
        temperature: 0.2,
        system,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal: withTimeout(120_000),
    });
    if (!res.ok) throw new HttpError(502, `AI provider error ${res.status}: ${await readError(res)}`);
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
      model?: string;
    };
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text || '')
      .join('\n')
      .trim();
    if (!text) throw new HttpError(502, 'AI provider returned an empty response');
    return {
      text,
      tokensIn: data.usage?.input_tokens ?? estimateTokens(system + JSON.stringify(messages)),
      tokensOut: data.usage?.output_tokens ?? estimateTokens(text),
      model: data.model || config.model,
      provider: config.provider,
    };
  }

  const res = await fetch(chatUrl(config.baseUrl, '/chat/completions'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, ...messages],
    }),
    signal: withTimeout(120_000),
  });
  if (!res.ok) throw new HttpError(502, `AI provider error ${res.status}: ${await readError(res)}`);

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new HttpError(502, 'AI provider returned an empty response');
  return {
    text,
    tokensIn: data.usage?.prompt_tokens ?? estimateTokens(system + JSON.stringify(messages)),
    tokensOut: data.usage?.completion_tokens ?? estimateTokens(text),
    model: data.model || config.model,
    provider: config.provider,
  };
}

function mockEmbed(text: string, dim = 256): number[] {
  const vector = new Array<number>(dim).fill(0);
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  for (const token of tokens) {
    const hash = createHash('sha256').update(token).digest();
    const index = hash.readUInt32LE(0) % dim;
    const sign = hash[4]! % 2 === 0 ? 1 : -1;
    vector[index] = (vector[index] ?? 0) + sign;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

/** `query: true` for a search question (some models embed questions and passages differently). */
export async function embedTexts(config: ProviderConfig, texts: string[], { query = false } = {}): Promise<number[][]> {
  if (!texts.length) return [];
  if (config.provider === 'mock') return texts.map((t) => mockEmbed(t));
  if (config.provider === 'builtin') return builtinEmbed(texts, { query });
  if (!config.baseUrl) throw new HttpError(400, 'Embedding provider base URL is not configured');
  if (!config.model) throw new HttpError(400, 'Embedding model is not configured');

  const res = await fetch(chatUrl(config.baseUrl, '/embeddings'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({ model: config.model, input: texts }),
    signal: withTimeout(90_000),
  });
  if (!res.ok) throw new HttpError(502, `Embedding provider error ${res.status}: ${await readError(res)}`);
  const data = (await res.json()) as { data?: { embedding?: number[]; index?: number }[] };
  const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const vectors = rows.map((r) => r.embedding ?? []);
  if (vectors.length !== texts.length || vectors.some((v) => !v.length)) {
    throw new HttpError(502, 'Embedding provider returned an unexpected payload');
  }
  return vectors;
}

/** Embeds a search question. */
export async function embedOne(config: ProviderConfig, text: string): Promise<number[] | null> {
  try {
    const [vector] = await embedTexts(config, [text], { query: true });
    return vector ?? null;
  } catch (error) {
    console.warn('[accord] embedding failed:', (error as Error).message);
    return null;
  }
}
