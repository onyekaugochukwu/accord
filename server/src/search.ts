import { searchThread } from './search-thread.js';
import type { RetrievalChunk, SearchOptions } from './search-text.js';

export * from './search-text.js';

/** Keyword and vector search over the knowledge base. Runs in its own thread, so chat never waits for it. */
export function hybridSearch(options: SearchOptions): Promise<RetrievalChunk[]> {
  return searchThread.search(options);
}
