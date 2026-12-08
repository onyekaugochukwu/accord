export interface TextChunk {
  text: string;
  page?: number;
  start?: number;
  end?: number;
}

export function chunkText(text: string, maxChars = 1400, overlap = 150): string[] {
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

  for (const paragraph of clean.split(/\n{2,}/)) {
    if (paragraph.length > maxChars) {
      flush();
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
    } else if (current.length + paragraph.length + 2 > maxChars) {
      const tail = current.slice(Math.max(0, current.length - overlap));
      flush();
      current = tail ? `${tail}\n${paragraph}` : paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  flush();
  return chunks.filter(Boolean);
}

export interface TranscriptSegment {
  text: string;
  start?: number;
  end?: number;
}

export function groupTranscript(segments: TranscriptSegment[], maxChars = 1400): TextChunk[] {
  const chunks: TextChunk[] = [];
  let current = '';
  let start: number | undefined;
  let end: number | undefined;

  const flush = () => {
    if (!current.trim()) return;
    chunks.push({ text: current.trim(), start, end });
    current = '';
    start = undefined;
    end = undefined;
  };

  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) continue;
    if (current.length + text.length + 1 > maxChars) {
      flush();
    }
    if (start === undefined) start = segment.start;
    current = current ? `${current} ${text}` : text;
    if (segment.end !== undefined) end = segment.end;
  }
  flush();
  return chunks;
}

export function fmtClock(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}
