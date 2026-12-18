import { groupTranscript, type TextChunk } from './text';

export interface TranscriptCue {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface Transcript {
  cues: TranscriptCue[];
  speakers: string[];
}

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;
// Zoom writes the speaker at the start of the cue, for example "Ada Lovelace: Good morning."
const SPEAKER = /^([^:\n]{1,60}):\s+(?=\S)/;

function seconds(stamp: string): number {
  return stamp
    .replace(',', '.')
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);
}

function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reads a WebVTT transcript such as the one Zoom saves with a cloud recording. */
export function parseVtt(source: string): Transcript {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^WEBVTT(?:\s|$)/.test(text)) {
    throw new Error('This is not a .vtt transcript. In Zoom, download “Audio transcript” from the recording page.');
  }
  const cues: TranscriptCue[] = [];
  for (const block of text.split(/\n[ \t]*\n+/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((line) => TIMING.test(line));
    // Headers, notes, and styles have no timing; a timing line follows at most one cue identifier.
    if (at < 0 || at > 1) continue;
    const [, start, end] = TIMING.exec(lines[at]!)!;
    const raw = lines.slice(at + 1).join('\n');
    const voice = /^\s*<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(raw)?.[1];
    const body = plainText(raw);
    if (!body) continue;
    cues.push({
      start: seconds(start!),
      end: seconds(end!),
      text: body,
      ...(voice ? { speaker: plainText(voice) } : {}),
    });
  }
  if (!cues.length) throw new Error('No spoken text was found in this transcript.');

  // Only treat "Something: ..." as a speaker when the file labels most of its cues that way.
  // Otherwise a sentence such as "Remember: osmosis is passive" would lose its first word.
  const labelled = cues.filter((cue) => !cue.speaker && SPEAKER.test(cue.text)).length;
  if (labelled * 2 > cues.length) {
    for (const cue of cues) {
      const match = cue.speaker ? null : SPEAKER.exec(cue.text);
      if (!match) continue;
      cue.speaker = match[1]!.trim();
      cue.text = cue.text.slice(match[0].length);
    }
  }
  return { cues, speakers: [...new Set(cues.flatMap((cue) => cue.speaker ?? []))] };
}

export function transcriptChunks(transcript: Transcript, keepNames: boolean): TextChunk[] {
  let previous: string | undefined;
  return groupTranscript(
    transcript.cues.map((cue) => {
      const named = keepNames && cue.speaker && cue.speaker !== previous;
      previous = cue.speaker;
      return { start: cue.start, end: cue.end, text: named ? `${cue.speaker}: ${cue.text}` : cue.text };
    }),
  );
}

/**
 * Points a recording link at a moment where the host supports it. Zoom has no documented way to do
 * this, so its links are returned unchanged and the reader uses the time shown beside the citation.
 */
export function recordingHref(href: string, start: number | null | undefined): string {
  if (start === undefined || start === null || !Number.isFinite(start)) return href;
  const url = new URL(href);
  const at = Math.max(0, Math.floor(start));
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host === 'youtu.be' || host === 'youtube.com') url.searchParams.set('t', `${at}s`);
  else if (host === 'vimeo.com') url.hash = `t=${at}s`;
  else if (/\.(mp4|m4v|webm|mov|mp3|m4a)$/i.test(url.pathname)) url.hash = `t=${at}`;
  return url.toString();
}
