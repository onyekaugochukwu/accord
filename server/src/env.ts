import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const dataDir = resolve(process.env.DATA_DIR || 'data');
mkdirSync(dataDir, { recursive: true });

function loadSecret(): string {
  if (process.env.ACCORD_SECRET && process.env.ACCORD_SECRET.length >= 16) {
    return process.env.ACCORD_SECRET;
  }
  const keyPath = resolve(dataDir, 'secret.key');
  if (existsSync(keyPath)) return readFileSync(keyPath, 'utf8').trim();
  const generated = randomBytes(32).toString('base64url');
  writeFileSync(keyPath, generated, { mode: 0o600 });
  console.warn('[accord] ACCORD_SECRET not set — generated data/secret.key. Back this file up.');
  return generated;
}

function megabytes(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number of megabytes`);
  return value * 1024 * 1024;
}

function wholeNumber(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export const env = {
  port: Number(process.env.PORT || 3000),
  dataDir,
  dbPath: resolve(process.env.DB_PATH || resolve(dataDir, 'accord.db')),
  webDist: resolve(process.env.WEB_DIST || 'web/dist'),
  secret: loadSecret(),
  nodeEnv: process.env.NODE_ENV || 'development',
  appOrigin: process.env.APP_ORIGIN || '',
  isProduction: (process.env.NODE_ENV || 'development') === 'production',
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  maxUploadBytes: megabytes('MAX_UPLOAD_MB', 50),
  userStorageBytes: megabytes('USER_STORAGE_MB', 1024),
  minFreeDiskBytes: megabytes('MIN_FREE_DISK_MB', 5120),
  offsite: {
    remote: (process.env.OFFSITE_REMOTE || '').trim(),
    key: (process.env.OFFSITE_KEY || '').trim(),
    hourUtc: wholeNumber('OFFSITE_HOUR_UTC', 2, 0, 23),
    historyDays: wholeNumber('OFFSITE_HISTORY_DAYS', 30, 1, 3650),
    rcloneBin: process.env.RCLONE_BIN || 'rclone',
  },
  huddles: {
    /** Most people in one huddle. Huddles connect everyone to everyone, which suits small groups. */
    maxPeople: wholeNumber('HUDDLE_MAX_PEOPLE', 4, 2, 8),
    /** TURN relay addresses, such as turn:turn.example.com:3478. Needed when people are behind strict networks. */
    turnUrls: (process.env.TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean),
    /** The coturn static-auth-secret. Accord hands out short-lived logins made from it. */
    turnSecret: (process.env.TURN_SECRET || '').trim(),
    /** Send all huddle media through the TURN relay. For troubleshooting, or where direct links must not be used. */
    relayOnly: ['1', 'true', 'yes'].includes((process.env.HUDDLE_RELAY_ONLY || '').toLowerCase()),
    stunUrls: (process.env.STUN_URLS ?? 'stun:stun.l.google.com:19302').split(',').map((url) => url.trim()).filter(Boolean),
  },
};
