// For off-site backups, use dist/offsite-restore.js, which also brings back stored files.
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const source = process.argv[2];
const confirmed = process.argv.includes('--yes');
if (!source) {
  console.error('Usage: node server/scripts/restore-backup.mjs <backup.db> --yes');
  process.exit(1);
}
if (!confirmed) {
  console.error('Refusing to overwrite the live database without --yes.');
  process.exit(1);
}
const sourcePath = resolve(source);
if (!existsSync(sourcePath)) {
  console.error(`Backup not found: ${sourcePath}`);
  process.exit(1);
}

const dataDir = resolve(process.env.DATA_DIR || 'data');
const target = join(dataDir, 'accord.db');
if (!existsSync(dataDir)) {
  console.error(`Data directory not found: ${dataDir}`);
  process.exit(1);
}
// The Accord server must be stopped before this runs; the script cannot reliably
// detect a running server, so it requires explicit --yes confirmation.

const db = new DatabaseSync(sourcePath, { readOnly: true });
const integrity = db.prepare('PRAGMA integrity_check').get();
console.log('integrity_check:', integrity?.integrity_check ?? integrity);
const hasWorkspace = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='workspaces'")
  .get();
db.close();
if (!hasWorkspace) {
  console.error('That file does not look like an Accord backup.');
  process.exit(1);
}

copyFileSync(sourcePath, target);
for (const suffix of ['-wal', '-shm']) {
  try {
    rmSync(`${target}${suffix}`);
  } catch {
    // ignore
  }
}
console.log(`Restored ${sourcePath} -> ${target}. Start Accord again.`);
