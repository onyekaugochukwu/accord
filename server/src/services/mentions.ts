import { db } from '../db.js';

export const BROADCAST_MENTIONS = new Set(['channel', 'here', 'all', 'everyone']);

export function broadcastMentionScope(body: string): 'channel' | 'here' | 'all' | null {
  const found = new Set<string>();
  for (const match of body.matchAll(/(^|[^\w@])@(channel|here|all|everyone)\b/gi)) {
    found.add(match[2]!.toLowerCase());
  }
  if (found.has('all') || found.has('everyone')) return 'all';
  if (found.has('channel')) return 'channel';
  if (found.has('here')) return 'here';
  return null;
}

export function extractMentionTokens(body: string): string[] {
  const ids = new Set<string>();
  for (const match of body.matchAll(/<@([a-zA-Z0-9-]+)>/g)) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids];
}

const WORD = /^[\p{L}\p{M}\p{N}_.-]+/u;

/**
 * People named after an @. A username reaches exactly one person. A full name ("@Sam Okafor") also
 * works while only one person has it; otherwise "@Sam Okafor" is read as the username "sam".
 */
export function resolveMentionedUsers(body: string, workspaceId: string): string[] {
  const people = (
    db
      .prepare("SELECT id, name, username FROM users WHERE workspace_id=? AND role != 'bot' AND disabled=0")
      .all(workspaceId) as { id: string; name: string; username: string | null }[]
  ).map((user) => ({ id: user.id, username: user.username, full: user.name.trim().toLowerCase() }));
  const ids = new Set(people.map((person) => person.id));
  const matched = new Set(extractMentionTokens(body).filter((id) => ids.has(id)));

  for (const match of body.matchAll(/(^|[^\w@])@/g)) {
    const rest = body.slice(match.index + match[0].length).normalize('NFC').toLowerCase();
    const named = people.filter(
      (person) =>
        /\s/.test(person.full) &&
        rest.startsWith(person.full) &&
        !/^[\p{L}\p{M}\p{N}_]/u.test(rest.slice(person.full.length)),
    );
    const longest = Math.max(0, ...named.map((person) => person.full.length));
    const byName = named.filter((person) => person.full.length === longest);
    const word = WORD.exec(rest)?.[0].replace(/[._-]+$/, '');
    const found = byName.length === 1 ? byName[0] : people.find((person) => word && person.username === word);
    if (found) matched.add(found.id);
  }
  return [...matched];
}

export function resolveAdminMentions(body: string, workspaceId: string): string[] {
  const admins = new Set(
    (
      db.prepare("SELECT id FROM users WHERE workspace_id=? AND role='admin' AND disabled=0").all(workspaceId) as {
        id: string;
      }[]
    ).map((row) => row.id),
  );
  return resolveMentionedUsers(body, workspaceId).filter((id) => admins.has(id));
}
