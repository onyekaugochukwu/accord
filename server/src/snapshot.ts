import { Worker } from 'node:worker_threads';
import { env } from './env.js';
import { workerFile } from './worker-file.js';

/**
 * Writes a consistent copy of the live database to `target`, which must not exist yet. This takes
 * seconds on a large database, so it runs in its own thread while the server keeps working.
 */
export function snapshotDatabase(target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile('snapshot-worker'), { workerData: { dbPath: env.dbPath, target } });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`The database copy stopped with code ${code}`));
    });
  });
}
