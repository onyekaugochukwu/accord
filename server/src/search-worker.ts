// Entry point of the search thread.
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { SearchEngine } from './search-engine.js';
import type { SearchReply, SearchRequest } from './search-thread.js';

const { dbPath } = workerData as { dbPath: string };
const db = new DatabaseSync(dbPath, { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000');
const engine = new SearchEngine(db);

parentPort!.on('message', ({ id, options }: SearchRequest) => {
  let reply: SearchReply;
  try {
    reply = { id, results: engine.search(options), appliedThrough: engine.vectors.appliedThrough };
  } catch (error) {
    reply = { id, error: (error as Error).message };
  }
  parentPort!.postMessage(reply);
});

try {
  engine.load();
} catch (error) {
  // Searches try again and report the problem if it persists.
  console.warn('[accord] could not preload vectors:', (error as Error).message);
}
