import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import webpush from 'web-push';
import { db } from './db.js';
import { env } from './env.js';
import { now } from './util.js';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

let cached: VapidKeys | null = null;

function loadKeys(): VapidKeys {
  if (cached) return cached;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    cached = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
    return cached;
  }
  const path = join(env.dataDir, 'vapid.json');
  if (existsSync(path)) {
    cached = JSON.parse(readFileSync(path, 'utf8')) as VapidKeys;
    return cached;
  }
  const generated = webpush.generateVAPIDKeys();
  cached = { publicKey: generated.publicKey, privateKey: generated.privateKey };
  writeFileSync(path, JSON.stringify(cached), { mode: 0o600 });
  return cached;
}

let initialized = false;

function init(): void {
  if (initialized) return;
  const keys = loadKeys();
  webpush.setVapidDetails('mailto:notifications@accord.local', keys.publicKey, keys.privateKey);
  initialized = true;
}

export function getVapidPublicKey(): string {
  return loadKeys().publicKey;
}

interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  try {
    init();
  } catch (error) {
    console.warn('[accord] push initialization failed:', (error as Error).message);
    return;
  }
  const subscriptions = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id=?')
    .all(userId) as unknown as {
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }[];
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        { TTL: 60 * 60 },
      );
      db.prepare('UPDATE push_subscriptions SET last_seen=? WHERE id=?').run(now(), subscription.id);
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(subscription.id);
      } else {
        console.warn('[accord] push delivery failed:', (error as Error).message);
      }
    }
  }
}
