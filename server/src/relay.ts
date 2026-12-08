import { randomUUID } from 'node:crypto';
import { HttpError } from './util.js';

export interface RelayEntry {
  id: string;
  workspaceId: string;
  channelId: string;
  uploaderId: string;
  name: string;
  mime: string;
  size: number;
  data: Buffer;
  createdAt: number;
  expiresAt: number;
}

const relays = new Map<string, RelayEntry>();
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_WORKSPACE_BYTES = 200 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

function totalBytes(): number {
  let total = 0;
  for (const entry of relays.values()) total += entry.size;
  return total;
}

function workspaceBytes(workspaceId: string): number {
  let total = 0;
  for (const entry of relays.values()) {
    if (entry.workspaceId === workspaceId) total += entry.size;
  }
  return total;
}

function purgeExpired(): void {
  const timestamp = Date.now();
  for (const [id, entry] of relays) {
    if (entry.expiresAt <= timestamp) relays.delete(id);
  }
}

const timer = setInterval(purgeExpired, 10 * 60_000);
timer.unref();

export function createRelay(input: {
  workspaceId: string;
  channelId: string;
  uploaderId: string;
  name: string;
  mime: string;
  data: Buffer;
}): RelayEntry {
  purgeExpired();
  if (!input.data.length) throw new HttpError(400, 'File is empty');
  if (input.data.length > MAX_FILE_BYTES) {
    throw new HttpError(413, 'Temporary shares are limited to 25 MB per file');
  }
  if (workspaceBytes(input.workspaceId) + input.data.length > MAX_WORKSPACE_BYTES) {
    throw new HttpError(429, 'Temporary share quota for this workspace is full; try again later');
  }
  if (totalBytes() + input.data.length > MAX_TOTAL_BYTES) {
    throw new HttpError(503, 'Temporary share capacity is full; try again later');
  }
  const now = Date.now();
  const entry: RelayEntry = {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    channelId: input.channelId,
    uploaderId: input.uploaderId,
    name: input.name.slice(0, 200),
    mime: input.mime.slice(0, 120),
    size: input.data.length,
    data: Buffer.from(input.data),
    createdAt: now,
    expiresAt: now + TTL_MS,
  };
  relays.set(entry.id, entry);
  return entry;
}

export function getRelay(id: string): RelayEntry | undefined {
  const entry = relays.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    relays.delete(id);
    return undefined;
  }
  return entry;
}

export function relayMetadata(id: string) {
  const entry = getRelay(id);
  if (!entry) return null;
  return {
    id: entry.id,
    workspaceId: entry.workspaceId,
    channelId: entry.channelId,
    uploaderId: entry.uploaderId,
    name: entry.name,
    mime: entry.mime,
    size: entry.size,
    expiresAt: entry.expiresAt,
  };
}

export function clearRelaysForWorkspace(workspaceId: string): void {
  for (const [id, entry] of relays) {
    if (entry.workspaceId === workspaceId) relays.delete(id);
  }
}
