import { mentionAfterAt } from './mentions';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { User } from '../types';
import { MathTex } from './MathTex';

let dateLocale: string | undefined;
const labels = {
  en: { today: 'Today', yesterday: 'Yesterday', now: 'just now', min: '{count} min ago', hour: '{count}h ago', day: '{count}d ago' },
  es: { today: 'Hoy', yesterday: 'Ayer', now: 'ahora mismo', min: 'hace {count} min', hour: 'hace {count} h', day: 'hace {count} d' },
  fr: { today: 'Aujourd’hui', yesterday: 'Hier', now: 'à l’instant', min: 'il y a {count} min', hour: 'il y a {count} h', day: 'il y a {count} j' },
  ar: { today: 'اليوم', yesterday: 'أمس', now: 'الآن', min: 'قبل {count} دقيقة', hour: 'قبل {count} ساعة', day: 'قبل {count} يوم' },
} as const;

export function setFormatLocale(locale: string | undefined): void {
  dateLocale = locale;
}

function label(key: keyof (typeof labels)['en'], count?: number): string {
  const table = labels[(dateLocale as keyof typeof labels) ?? 'en'] ?? labels.en;
  return table[key].replaceAll('{count}', String(count ?? ''));
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]![0] ?? '' : '';
  return (first + last).toUpperCase();
}

export function avatarStyle(avatar: string | null | undefined): CSSProperties {
  const [a1, a2] = (avatar || '#7c5cff,#4c1d95').split(',');
  return { '--a1': a1 || '#7c5cff', '--a2': a2 || '#4c1d95' } as CSSProperties;
}

export function fmtTime(ts: number): string {
  return new Intl.DateTimeFormat(dateLocale, { hour: 'numeric', minute: '2-digit' }).format(ts);
}

export function fmtDateLabel(ts: number): string {
  const date = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, today)) return label('today');
  if (sameDay(date, yesterday)) return label('yesterday');
  return new Intl.DateTimeFormat(dateLocale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

export function fmtRelative(ts: number): string {
  const diff = Date.now() - ts;
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return label('now');
  if (minutes < 60) return label('min', minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return label('hour', hours);
  const days = Math.round(hours / 24);
  return label('day', days);
}

export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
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

const TOKEN = /<@([a-zA-Z0-9-]+)>/g;
const AT = /(^|[\s(])@/g;
// Maths: \( … \), \[ … \] and $$ … $$. A single $ is left alone, since chat is full of prices.
const INLINE = /(\\\([^\n]+?\\\)|\\\[[^\n]+?\\\]|\$\$[^\n]+?\$\$|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+|\[[SWR]\d+\])/g;

export function renderInline(text: string, users: User[], keyPrefix = 'i'): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;

  const pushText = (value: string) => {
    if (!value) return;
    let last = 0;
    for (const match of value.matchAll(AT)) {
      const at = match.index + match[0].length;
      const mention = at > last || last === 0 ? mentionAfterAt(value.slice(at), users) : null;
      if (!mention) continue;
      if (at - 1 > last) nodes.push(value.slice(last, at - 1));
      const end = at + mention.length;
      nodes.push(
        <span className="mention" key={`${keyPrefix}-m-${index++}`} title={mention.person.name}>
          @{value.slice(at, end)}
        </span>,
      );
      last = end;
    }
    if (last < value.length) nodes.push(value.slice(last));
  };

  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > cursor) pushText(text.slice(cursor, start));
    const token = match[0]!;
    if (token.startsWith('\\(') || token.startsWith('\\[') || token.startsWith('$$')) {
      const tex = token.slice(2, -2).trim();
      nodes.push(<MathTex key={`${keyPrefix}-x-${index++}`} tex={tex} display={!token.startsWith('\\(')} />);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={`${keyPrefix}-c-${index++}`}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${index++}`}>
          {renderInline(token.slice(2, -2), users, `${keyPrefix}-b${index}`)}
        </strong>,
      );
    } else if (token.startsWith('~~')) {
      nodes.push(
        <span key={`${keyPrefix}-s-${index++}`} className="strike">
          {token.slice(2, -2)}
        </span>,
      );
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-i-${index++}`}>
          {renderInline(token.slice(1, -1), users, `${keyPrefix}-i${index}`)}
        </em>,
      );
    } else if (token.startsWith('[') && token.includes('](')) {
      const linked = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      const url = linked ? safeUrl(linked[2]) : null;
      if (linked && url) {
        nodes.push(
          <a key={`${keyPrefix}-md-${index++}`} href={url} target="_blank" rel="noreferrer noopener">
            {linked[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (/^\[[SWR]\d+\]$/.test(token)) {
      nodes.push(
        <span className="cite-chip" key={`${keyPrefix}-r-${index++}`}>
          {token}
        </span>,
      );
    } else if (/^https?:\/\//.test(token)) {
      nodes.push(
        <a key={`${keyPrefix}-l-${index++}`} href={token} target="_blank" rel="noreferrer noopener">
          {token}
        </a>,
      );
    }
    cursor = start + token.length;
  }
  if (cursor < text.length) pushText(text.slice(cursor));

  return nodes;
}

function isBlockStart(line: string): boolean {
  return (
    /^\s*```/.test(line) ||
    /^\s*(\$\$|\\\[)/.test(line) ||
    /^\s*#{1,6}\s+/.test(line) ||
    /^\s*(---+|\*\*\*+|___+)\s*$/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*([-*+]|\d+\.)\s+/.test(line)
  );
}

function renderLine(line: string, users: User[], keyPrefix: string): ReactNode[] {
  interface Piece {
    text: string;
    user?: User;
  }
  const pieces: Piece[] = [];
  let cursor = 0;
  for (const match of line.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    if (start > cursor) pieces.push({ text: line.slice(cursor, start) });
    const user = users.find((candidate) => candidate.id === match[1]);
    pieces.push({ text: `@${user?.name ?? 'member'}`, user });
    cursor = start + match[0].length;
  }
  if (cursor < line.length) pieces.push({ text: line.slice(cursor) });

  const nodes: ReactNode[] = [];
  let counter = 0;
  for (const piece of pieces) {
    if (piece.user) {
      nodes.push(
        <span className="mention" key={`${keyPrefix}-tm-${counter++}`} title={piece.user.name}>
          {piece.text}
        </span>,
      );
    } else {
      nodes.push(...renderInline(piece.text, users, `${keyPrefix}-${counter++}`));
    }
  }
  return nodes;
}

function renderLines(lines: string[], users: User[], keyPrefix: string): ReactNode[] {
  return lines.map((line, index) => (
    <span key={`${keyPrefix}-ln-${index}`}>
      {index > 0 ? <br /> : null}
      {renderLine(line, users, `${keyPrefix}-ln-${index}`)}
    </span>
  ));
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{language || 'code'}</span>
        <button type="button" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function renderBody(body: string, users: User[], keyPrefix = 'm'): ReactNode {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;
  const nextKey = (name: string) => `${keyPrefix}-${name}-${key++}`;

  while (index < lines.length) {
    const line = lines[index]!;

    const fence = /^\s*```([a-zA-Z0-9_+#.-]*)\s*$/.exec(line);
    if (fence) {
      const language = fence[1] ?? '';
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index]!)) {
        code.push(lines[index]!);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(<CodeBlock key={nextKey('code')} code={code.join('\n')} language={language} />);
      continue;
    }

    if (/^\s*$/.test(line)) {
      index += 1;
      continue;
    }

    // Display maths over several lines: a line starting $$ or \[ runs until its closing $$ or \].
    const mathOpen = /^\s*(\$\$|\\\[)(.*)$/.exec(line);
    if (mathOpen) {
      const close = mathOpen[1] === '$$' ? '$$' : '\\]';
      const rest = mathOpen[2]!;
      const parts: string[] = [];
      let end = rest.indexOf(close);
      let after = '';
      let scan = index;
      if (end >= 0) {
        parts.push(rest.slice(0, end));
        after = rest.slice(end + close.length);
      } else {
        parts.push(rest);
        scan += 1;
        while (scan < lines.length && scan - index <= 60) {
          const found = lines[scan]!.indexOf(close);
          if (found >= 0) {
            parts.push(lines[scan]!.slice(0, found));
            after = lines[scan]!.slice(found + close.length);
            end = found;
            break;
          }
          parts.push(lines[scan]!);
          scan += 1;
        }
      }
      if (end >= 0 && parts.join('').trim()) {
        blocks.push(<MathTex key={nextKey('math')} tex={parts.join('\n').trim()} display />);
        index = scan + 1;
        if (after.trim()) lines.splice(index, 0, after);
        continue;
      }
    }

    const heading = /^\s*(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      blocks.push(
        <div className={`md-heading md-h${level}`} key={nextKey('h')}>
          {renderLine(heading[2]!, users, nextKey('h'))}
        </div>,
      );
      index += 1;
      continue;
    }

    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push(<hr className="md-hr" key={nextKey('hr')} />);
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index]!)) {
        quote.push(lines[index]!.replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote className="md-quote" key={nextKey('q')}>
          {renderLines(quote, users, nextKey('q'))}
        </blockquote>,
      );
      continue;
    }

    const listItem = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (listItem) {
      const ordered = /\d+\./.test(listItem[1]!);
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(lines[index]!);
        if (!match || /\d+\./.test(match[1]!) !== ordered) break;
        let text = match[2]!;
        index += 1;
        while (
          index < lines.length &&
          /^\s{2,}\S/.test(lines[index]!) &&
          !/^\s*([-*+]|\d+\.)\s+/.test(lines[index]!) &&
          !/^\s*```/.test(lines[index]!)
        ) {
          text += `\n${lines[index]!.trim()}`;
          index += 1;
        }
        items.push(text);
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag className="md-list" key={nextKey('list')}>
          {items.map((item, itemIndex) => (
            <li key={`${keyPrefix}-li-${key}-${itemIndex}`}>
              {renderLines(item.split('\n'), users, `${keyPrefix}-li-${key}-${itemIndex}`)}
            </li>
          ))}
        </ListTag>,
      );
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && !/^\s*$/.test(lines[index]!) && !isBlockStart(lines[index]!)) {
      paragraph.push(lines[index]!);
      index += 1;
    }
    if (!paragraph.length) {
      paragraph.push(lines[index]!);
      index += 1;
    }
    blocks.push(
      <div className="md-para" key={nextKey('p')}>
        {renderLines(paragraph, users, nextKey('p'))}
      </div>,
    );
  }

  return <>{blocks}</>;
}

export function plainText(body: string, users: User[]): string {
  return body
    .replace(TOKEN, (_, id: string) => `@${users.find((user) => user.id === id)?.name ?? 'member'}`)
    .replace(/[*_~`]/g, '');
}
