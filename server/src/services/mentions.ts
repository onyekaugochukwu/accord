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

const WORD = /^[\p{L}\p{N}_.-]+/u;

/**
 * People named after an @. A full name ("@Sam Okafor") wins. A first name on its own reaches
 * everyone who has it, so nobody is silently missed when two people share one.
 */
export function resolveMentionedUsers(body: string, workspaceId: string): string[] {
  const users = db
    .prepare("SELECT id, name FROM users WHERE workspace_id=? AND role != 'bot' AND disabled=0")
    .all(workspaceId) as unknown as { id: string; name: string }[];
  const people = users.map((user) => ({
    id: user.id,
    full: user.name.toLowerCase(),
    first: user.name.split(/\s+/)[0]!.toLowerCase(),
  }));
  const ids = new Set(people.map((person) => person.id));
  const matched = new Set(extractMentionTokens(body).filter((id) => ids.has(id)));

  for (const match of body.matchAll(/(^|[^\w@])@/g)) {
    const rest = body.slice(match.index + match[0].length).toLowerCase();
    const named = people.filter(
      (person) => rest.startsWith(person.full) && !/^[\p{L}\p{N}_]/u.test(rest.slice(person.full.length)),
    );
    const longest = Math.max(0, ...named.map((person) => person.full.length));
    let found = named.filter((person) => person.full.length === longest);
    if (!found.length) {
      const word = WORD.exec(rest)?.[0].replace(/[.-]+$/, '');
      if (!word || BROADCAST_MENTIONS.has(word)) continue;
      found = people.filter((person) => person.first === word);
    }
    for (const person of found) matched.add(person.id);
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
