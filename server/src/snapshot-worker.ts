// Entry point of the thread that copies the database for one backup, then ends.
import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';

const { dbPath, target } = workerData as { dbPath: string; target: string };
const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}
