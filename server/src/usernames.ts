/** Words that already mean something after an @, or that would look official. */
const RESERVED = new Set(['channel', 'here', 'all', 'everyone', 'accord']);
const MAX_LENGTH = 30;
const VALID = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}._-]*[\p{L}\p{M}\p{N}])?$/u;

export function normalizeUsername(value: string): string {
  return value.trim().replace(/^@/, '').normalize('NFC').toLowerCase();
}

export function usernameProblem(username: string): string | null {
  if (username.length > MAX_LENGTH) return `Usernames can have at most ${MAX_LENGTH} characters`;
  if (!VALID.test(username)) {
    return 'Usernames can use letters, numbers, dots, dashes, and underscores, and must start and end with a letter or number';
  }
  return RESERVED.has(username) ? `@${username} is reserved. Choose another username` : null;
}

/** The first free username for a person: sam, then sam.okafor, then sam.okafor2, and so on. */
export function suggestUsername(name: string, isTaken: (username: string) => boolean): string {
  const words = normalizeUsername(name)
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{M}\p{N}]/gu, '').replace(/^\p{M}+/u, ''))
    .filter(Boolean);
  const free = (username: string) => !usernameProblem(username) && !isTaken(username);
  // Cut by character, so a letter stored as two units is never split, and leave room for a number.
  const shorten = (value: string) => [...value].slice(0, 12).join('');
  const first = shorten(words[0] ?? '') || 'member';
  const full = words.length > 1 ? `${first}.${shorten(words[words.length - 1]!)}` : first;
  if (free(first)) return first;
  if (free(full)) return full;
  for (let number = 2; ; number += 1) {
    if (free(`${full}${number}`)) return `${full}${number}`;
  }
}
