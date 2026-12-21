import type { ChannelRow } from './db.js';
import { hybridSearch } from './search.js';
import { safeJson, stripMentions } from './util.js';

/** Material with this tag is used for drafts, which staff check, but is never shown to members directly. */
export const STAFF_ONLY_TAG = 'staff-only';

export interface Passage {
  id: number;
  title: string;
  text: string;
  url: string | null;
  page?: number;
  start?: number;
}

/** True if the passage is about "module 2" when the question is about "module 3". */
export function aboutAnotherNumber(question: string, passage: string): boolean {
  const numbered = (text: string) => [...text.toLowerCase().matchAll(/(\p{L}{3,})\s+(\d+)/gu)].map((match) => [match[1]!, match[2]!]);
  const found = numbered(passage);
  return numbered(question).some(([word, number]) => {
    const same = found.filter(([other]) => other === word);
    return same.length > 0 && !same.some(([, other]) => other === number);
  });
}

/**
 * Course passages that match an open question, for members to read while they wait for staff.
 * No AI is involved, so this is instant and works when the AI is paused or over its limits.
 */
export async function coursePassages(channel: ChannelRow, body: string): Promise<Passage[]> {
  const question = stripMentions(body);
  const chunks = await hybridSearch({
    workspaceId: channel.workspace_id,
    question,
    scopes: safeJson<string[]>(channel.kb_scopes, []),
    topK: 30,
    relevantOnly: true,
  });
  return chunks
    .filter(
      (chunk) =>
        // Saved answers can come from private channels. Members get theirs from the answer library.
        chunk.sourceType !== 'approved_answer' &&
        !chunk.tags.includes(STAFF_ONLY_TAG) &&
        !aboutAnotherNumber(question, `${chunk.title}\n${chunk.text}`),
    )
    .slice(0, 3)
    .map((chunk) => ({
      id: chunk.chunkId,
      title: chunk.title,
      text: chunk.text,
      // Recording links can carry a passcode, so only web pages are linked.
      url: chunk.sourceType === 'url' ? chunk.sourceUrl : null,
      page: chunk.meta.page,
      start: chunk.meta.start,
    }));
}
