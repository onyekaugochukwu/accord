// Command line: restores the database and files from the off-site backup. Accord must be stopped.
// This must not import db.js, which would open the live database being replaced.
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from './env.js';
import { CRYPT_ROOT, CURRENT, HISTORY, offsiteProblem, rclone } from './rclone.js';

interface RestorePoint {
  id: string;
  state: string;
  takenAt: string;
  size: number;
}

async function restorePoints(): Promise<RestorePoint[]> {
  const entries = JSON.parse(
    await rclone(
      'lsjson', '-R', '--files-only',
      '--include', '/current/state/accord.db', '--include', '/history/*/state/accord.db', CRYPT_ROOT,
    ),
  ) as { Path: string; ModTime: string; Size: number }[];
  return entries
    .map((entry) => ({
      id: entry.Path.startsWith('current/') ? 'latest' : entry.Path.split('/')[1]!,
      state: CRYPT_ROOT + entry.Path.replace(/\/accord\.db$/, ''),
      takenAt: new Date(entry.ModTime).toISOString(),
      size: entry.Size,
    }))
    .sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}

/** Checks the downloaded database and returns the paths of the files it needs. */
function inspect(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (check.integrity_check !== 'ok') throw new Error(`The backup is damaged: ${check.integrity_check}`);
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name),
    );
    if (!tables.has('workspaces')) throw new Error('That backup is not an Accord database.');
    if (!tables.has('stored_files')) return [];
    const rows = db.prepare('SELECT id FROM stored_files').all() as { id: string }[];
    return rows.map(({ id }) => `${id.slice(0, 2)}/${id}`);
  } finally {
    db.close();
  }
}

async function restore(point: RestorePoint): Promise<void> {
  const incoming = join(env.dataDir, 'offsite-restore');
  rmSync(incoming, { recursive: true, force: true });
  mkdirSync(incoming, { recursive: true, mode: 0o700 });
  console.log(`Downloading the database from ${point.takenAt}…`);
  await rclone('copy', point.state, incoming);
  const needed = inspect(join(incoming, 'accord.db'));

  // Files never change once stored, so any copy of an id is the right one, and files already here
  // are kept. Ones deleted after this backup was taken are in the history folders.
  const filesDir = join(env.dataDir, 'files');
  mkdirSync(filesDir, { recursive: true });
  const missing = () => needed.filter((path) => !existsSync(join(filesDir, path)));
  const top = (await rclone('lsf', '--dirs-only', CRYPT_ROOT)).split('\n');
  const history = top.includes('history/')
    ? (await rclone('lsf', '--dirs-only', HISTORY)).split('\n').filter(Boolean).sort().reverse()
    : [];
  const sources = [`${CURRENT}/files`, ...history.map((run) => `${HISTORY}/${run}files`)];
  const list = join(incoming, 'needed.txt');
  let failure: Error | null = null;
  for (const source of sources) {
    const paths = missing();
    if (!paths.length) break;
    writeFileSync(list, paths.join('\n'));
    console.log(`Looking for ${paths.length} files in ${source.slice(CRYPT_ROOT.length)}…`);
    try {
      await rclone('copy', source, filesDir, '--files-from-raw', list);
    } catch (error) {
      // Many runs remove no files, so a history folder without any is normal.
      if (!/directory not found/i.test((error as Error).message)) failure = error as Error;
    }
  }
  const lost = missing();
  if (lost.length && failure) {
    throw new Error(`${lost.length} files could not be downloaded, so nothing was replaced: ${failure.message}`);
  }

  // Everything is here, so swap it in. The replaced files are renamed, never deleted.
  const suffix = `.before-restore-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}`;
  for (const extra of ['', '-wal', '-shm']) {
    if (existsSync(env.dbPath + extra)) renameSync(env.dbPath + extra, env.dbPath + suffix + extra);
  }
  renameSync(join(incoming, 'accord.db'), env.dbPath);
  const hasKey = existsSync(join(incoming, 'secret.key'));
  for (const name of ['secret.key', 'vapid.json']) {
    if (!existsSync(join(incoming, name))) continue;
    const target = join(env.dataDir, name);
    if (existsSync(target)) renameSync(target, target + suffix);
    renameSync(join(incoming, name), target);
  }
  rmSync(incoming, { recursive: true, force: true });

  console.log(`\nRestored the backup from ${point.takenAt} with ${needed.length - lost.length} files. Start Accord again.`);
  console.log(`The previous database, if there was one, is now ${env.dbPath}${suffix}`);
  if (lost.length) console.log(`WARNING: ${lost.length} files are not in the backup and will show as missing.`);
  if (!process.env.ACCORD_SECRET && !hasKey) {
    console.log('WARNING: set ACCORD_SECRET to its original value, or AI and email passwords must be entered again.');
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const problem = offsiteProblem();
  if (problem) throw new Error(problem === 'off' ? 'Set OFFSITE_REMOTE and OFFSITE_KEY first.' : problem);
  const points = await restorePoints();
  if (!points.length) {
    throw new Error('No backup was found. Check that OFFSITE_REMOTE and OFFSITE_KEY match the original server.');
  }
  if (!args.includes('--yes')) {
    console.log('Available backups, newest first:\n');
    for (const point of points) {
      console.log(`  ${point.id.padEnd(22)} taken ${point.takenAt}  ${(point.size / 1024 / 1024).toFixed(1)} MB`);
    }
    console.log('\nStop Accord, then add --yes to restore the latest, or --at <name> --yes for an older one.');
    return;
  }
  const wanted = args.includes('--at') ? args[args.indexOf('--at') + 1] : 'latest';
  const point = points.find((entry) => entry.id === wanted);
  if (!point) throw new Error(`There is no backup named ${wanted}. Run without --yes to list them.`);
  await restore(point);
}

main().catch((error: Error) => {
  console.error(`Restore failed: ${error.message}`);
  process.exitCode = 1;
});
