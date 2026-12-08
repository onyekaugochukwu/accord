import type { ProviderConfig } from './providers.js';
import { HttpError } from '../util.js';

export interface WebResult {
  title: string;
  url: string;
  content: string;
}

function allowlistFrom(config: ProviderConfig): string[] {
  const raw = config.extra.allowlist;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .filter(Boolean);
}

function allowedHost(url: string, allowlist: string[]): boolean {
  if (!allowlist.length) return true;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    return allowlist.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function topK(config: ProviderConfig): number {
  const raw = Number(config.extra.topK ?? 5);
  return Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 1), 10) : 5;
}

export async function webSearch(config: ProviderConfig, query: string): Promise<WebResult[]> {
  if (config.extra.enabled === false) return [];
  const allowlist = allowlistFrom(config);
  const limit = topK(config);
  const signal = AbortSignal.timeout(12_000);

  try {
    if (config.provider === 'tavily') {
      const res = await fetch(`${config.baseUrl || 'https://api.tavily.com'}/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: config.apiKey,
          query,
          max_results: limit,
          include_answer: false,
          include_domains: allowlist,
        }),
        signal,
      });
      if (!res.ok) throw new HttpError(502, `Search provider error ${res.status}`);
      const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
      return (data.results ?? [])
        .filter((r) => r.url && allowedHost(r.url, allowlist))
        .slice(0, limit)
        .map((r) => ({ title: r.title || r.url || '', url: r.url || '', content: (r.content || '').slice(0, 1200) }));
    }

    if (config.provider === 'brave') {
      const url = new URL(`${config.baseUrl || 'https://api.search.brave.com'}/res/v1/web/search`);
      url.searchParams.set('q', query);
      url.searchParams.set('count', String(limit));
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': config.apiKey,
        },
        signal,
      });
      if (!res.ok) throw new HttpError(502, `Search provider error ${res.status}`);
      const data = (await res.json()) as {
        web?: { results?: { title?: string; url?: string; description?: string }[] };
      };
      return (data.web?.results ?? [])
        .filter((r) => r.url && allowedHost(r.url, allowlist))
        .slice(0, limit)
        .map((r) => ({ title: r.title || r.url || '', url: r.url || '', content: (r.description || '').slice(0, 1200) }));
    }

    const base = (config.baseUrl || '').replace(/\/+$/, '');
    if (!base) throw new HttpError(400, 'SearXNG base URL is required');
    const url = new URL(`${base}/search`);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'json');
    const res = await fetch(url, { signal });
    if (!res.ok) throw new HttpError(502, `Search provider error ${res.status}`);
    const data = (await res.json()) as {
      results?: { title?: string; url?: string; content?: string; snippet?: string }[];
    };
    return (data.results ?? [])
      .filter((r) => r.url && allowedHost(r.url, allowlist))
      .slice(0, limit)
      .map((r) => ({
        title: r.title || r.url || '',
        url: r.url || '',
        content: (r.content || r.snippet || '').slice(0, 1200),
      }));
  } catch (error) {
    console.warn('[accord] web search failed:', (error as Error).message);
    return [];
  }
}
