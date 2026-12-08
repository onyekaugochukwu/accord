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

interface AdminRow {
  id: string;
  name: string;
  role: string;
}

export function extractMentionTokens(body: string): string[] {
  const ids = new Set<string>();
  for (const match of body.matchAll(/<@([a-zA-Z0-9-]+)>/g)) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids];
}

export function resolveMentionedUsers(body: string, workspaceId: string): string[] {
  const users = db
    .prepare("SELECT id, name FROM users WHERE workspace_id=? AND role != 'bot' AND disabled=0")
    .all(workspaceId) as unknown as { id: string; name: string }[];
  if (!users.length) return [];

  const byId = new Map(users.map((user) => [user.id, user]));
  const matched = new Set<string>();
  for (const id of extractMentionTokens(body)) {
    if (byId.has(id)) matched.add(id);
  }

  const nameMap = new Map<string, string>();
  for (const user of users) {
    nameMap.set(user.name.toLowerCase(), user.id);
    const first = user.name.split(/\s+/)[0]?.toLowerCase();
    if (first) nameMap.set(first, user.id);
  }
  for (const match of body.matchAll(/(^|[^\w@])@([\p{L}\p{N}_.-]+)/gu)) {
    const name = match[2]?.toLowerCase().replace(/[.-]+$/, '');
    if (!name || BROADCAST_MENTIONS.has(name)) continue;
    const id = nameMap.get(name);
    if (id) matched.add(id);
  }
  return [...matched];
}

export function resolveAdminMentions(body: string, workspaceId: string): string[] {
  const admins = db
    .prepare("SELECT id, name, role FROM users WHERE workspace_id=? AND role='admin' AND disabled=0")
    .all(workspaceId) as unknown as AdminRow[];
  if (!admins.length) return [];

  const byId = new Map(admins.map((admin) => [admin.id, admin]));
  const matched = new Set<string>();

  for (const id of extractMentionTokens(body)) {
    if (byId.has(id)) matched.add(id);
  }

  const nameMap = new Map<string, string>();
  for (const admin of admins) {
    nameMap.set(admin.name.toLowerCase(), admin.id);
    const first = admin.name.split(/\s+/)[0]?.toLowerCase();
    if (first) nameMap.set(first, admin.id);
  }

  for (const match of body.matchAll(/(^|[^\w@])@([\p{L}\p{N}_.-]+)/gu)) {
    const name = match[2]?.toLowerCase().replace(/[.-]+$/, '');
    if (!name || BROADCAST_MENTIONS.has(name)) continue;
    const id = nameMap.get(name);
    if (id) matched.add(id);
  }

  return [...matched];
}
