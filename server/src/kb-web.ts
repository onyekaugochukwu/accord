import { HttpError } from './util.js';

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0') return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  return false;
}

export async function fetchPage(url: string): Promise<{ title: string; text: string }> {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new HttpError(400, 'Only http(s) URLs are supported');
  if (isPrivateHost(parsed.hostname)) {
    throw new HttpError(400, 'Private or local addresses cannot be fetched. Paste the text instead.');
  }

  const res = await fetch(parsed, {
    headers: {
      'user-agent': 'AccordBot/0.1 (+self-hosted knowledge base)',
      accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
    },
    signal: AbortSignal.timeout(20_000),
    redirect: 'follow',
  });
  if (!res.ok) throw new HttpError(502, `The page returned HTTP ${res.status}`);
  const contentType = res.headers.get('content-type') || '';
  if (!/text\/html|text\/plain/i.test(contentType)) {
    throw new HttpError(415, 'That URL did not return HTML or text');
  }
  const length = Number(res.headers.get('content-length') || 0);
  if (length > 5_000_000) throw new HttpError(413, 'The page is too large to index');

  let html = await res.text();
  if (html.length > 5_000_000) html = html.slice(0, 5_000_000);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]!).replace(/\s+/g, ' ').trim() : parsed.hostname;

  const text = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
    .slice(0, 1_500_000);

  if (text.length < 20) throw new HttpError(422, 'No readable text was found at that URL');
  return { title: title.slice(0, 200), text };
}

