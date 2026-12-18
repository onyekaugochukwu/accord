import { Worker } from 'node:worker_threads';
import { db } from './db.js';
import { env } from './env.js';
import type { RetrievalChunk, SearchOptions } from './search-text.js';
import { workerFile } from './worker-file.js';

export interface SearchRequest {
  id: number;
  options: SearchOptions;
}

export type SearchReply =
  | { id: number; results: RetrievalChunk[]; appliedThrough: number }
  | { id: number; error: string };

interface Pending {
  options: SearchOptions;
  retried: boolean;
  timer: NodeJS.Timeout;
  resolve: (results: RetrievalChunk[]) => void;
  reject: (error: Error) => void;
}

const TIMEOUT_MS = 60_000;

/** Main-thread side of the search thread. Starts it when needed and replaces it if it stops. */
class SearchThread {
  private worker: Worker | null = null;
  private nextId = 1;
  private prunedThrough = 0;
  private readonly pending = new Map<number, Pending>();

  start(): void {
    this.running();
  }

  search(options: SearchOptions): Promise<RetrievalChunk[]> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The knowledge-base search took too long'));
        // The thread is stuck. Replacing it lets any other waiting searches run.
        void this.worker?.terminate();
      }, TIMEOUT_MS);
      this.pending.set(id, { options, retried: false, timer, resolve, reject });
      this.send(id, options);
    });
  }

  /** Stops the current thread. Waiting searches continue in a new one. */
  async restart(): Promise<void> {
    await this.worker?.terminate();
  }

  private send(id: number, options: SearchOptions): void {
    const worker = this.running();
    worker.ref();
    worker.postMessage({ id, options } satisfies SearchRequest);
  }

  private running(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(workerFile('search-worker'), { workerData: { dbPath: env.dbPath } });
    this.worker = worker;
    worker.unref();
    worker.on('message', (reply: SearchReply) => this.receive(reply));
    worker.on('error', (error) => console.warn('[accord] search thread failed:', error.message));
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null;
      // Retry once. A search that stops the thread twice is itself the problem.
      for (const [id, request] of [...this.pending]) {
        if (request.retried) {
          this.take(id)?.reject(new Error('The knowledge-base search stopped unexpectedly'));
        } else {
          request.retried = true;
          this.send(id, request.options);
        }
      }
    });
    return worker;
  }

  private take(id: number): Pending | undefined {
    const request = this.pending.get(id);
    if (!request) return undefined;
    clearTimeout(request.timer);
    this.pending.delete(id);
    // An idle thread must not keep the process from exiting.
    if (!this.pending.size) this.worker?.unref();
    return request;
  }

  private receive(reply: SearchReply): void {
    const request = this.take(reply.id);
    if ('error' in reply) {
      request?.reject(new Error(reply.error));
      return;
    }
    request?.resolve(reply.results);
    if (reply.appliedThrough > this.prunedThrough) {
      try {
        db.prepare('DELETE FROM kb_vector_changes WHERE seq <= ?').run(reply.appliedThrough);
        this.prunedThrough = reply.appliedThrough;
      } catch (error) {
        console.warn('[accord] could not clear applied vector changes:', (error as Error).message);
      }
    }
  }
}

export const searchThread = new SearchThread();
