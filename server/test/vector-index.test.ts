import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-vector-test-'));
const { db } = await import('../src/db.js');
const { blobToVector, cosineSimilarity } = await import('../src/util.js');

let seed = 3;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const vector = (dim: number) => Float32Array.from({ length: dim }, () => random() - 0.4);
const blob = (values: Float32Array) => Buffer.from(Float32Array.from(values).buffer);

for (const ws of ['a', 'b']) {
  db.prepare("INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,'{}',1)").run(ws, ws, ws);
  for (const n of [1, 2, 3]) {
    db.prepare("INSERT INTO kb_documents (id,workspace_id,title,created_at) VALUES (?,?,'t',1)").run(ws + n, ws);
  }
}
const addChunk = (doc: string, dim: number | null) =>
  Number(
    db
      .prepare("INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim) VALUES (?,?,0,'x','{}',?,?)")
      .run(doc, doc[0]!, dim ? blob(vector(dim)) : null, dim).lastInsertRowid,
  );
// More than one 1,024-vector block and more than one 500-row load step, before the index exists.
for (let i = 0; i < 2600; i += 1) addChunk(`${i % 5 ? 'a' : 'b'}${(i % 3) + 1}`, i % 7 ? 6 : 5);

const { DatabaseSync } = await import('node:sqlite');
const { env } = await import('../src/env.js');
const { SearchEngine } = await import('../src/search-engine.js');
const { hybridSearch } = await import('../src/search.js');
const { searchThread } = await import('../src/search-thread.js');
const { createBackup, backupPath, listBackups } = await import('../src/backup.js');

// The same read-only connection and engine the search thread uses, called directly.
const engine = new SearchEngine(new DatabaseSync(env.dbPath, { readOnly: true }));
const nearestChunks = (options: Parameters<typeof engine.vectors.nearest>[0]) => {
  engine.load();
  return engine.vectors.nearest(options);
};

const readCommitted = new DatabaseSync(env.dbPath, { readOnly: true });

function assertMatchesDatabase(step: string, source = db): void {
  for (const workspaceId of ['a', 'b']) {
    for (const dim of [5, 6]) {
      for (const documents of [null, new Set([`${workspaceId}2`])]) {
        const query = vector(dim);
        const rows = source
          .prepare('SELECT id, document_id, embedding FROM kb_chunks WHERE workspace_id=? AND dim=? AND embedding IS NOT NULL')
          .all(workspaceId, dim) as { id: number; document_id: string; embedding: Uint8Array }[];
        const expected = rows
          .filter((row) => !documents || documents.has(row.document_id))
          .map((row) => ({ id: row.id, score: cosineSimilarity(query, blobToVector(row.embedding)) }))
          .filter((row) => row.score > 0.02)
          .sort((x, y) => y.score - x.score);
        const actual = nearestChunks({ workspaceId, query, documents, limit: 10_000, above: 0.02 });
        const context = `${step}: workspace ${workspaceId}, ${dim} dimensions`;
        // Float rounding can flip a score sitting exactly on the threshold, so compare clear ones.
        const clear = expected.filter((row) => row.score > 0.0201);
        const found = new Map(actual.map((match) => [match.chunkId, match.similarity]));
        assert.ok(Math.abs(actual.length - expected.length) <= expected.length - clear.length + 2, context);
        for (const row of clear) assert.ok(Math.abs((found.get(row.id) ?? -9) - row.score) < 1e-5, context);
        for (let i = 1; i < actual.length; i += 1) assert.ok(actual[i - 1]!.similarity >= actual[i]!.similarity, context);
      }
    }
  }
}

test('the index always matches the database, however chunks change', () => {
  assertMatchesDatabase('first load');
  db.prepare('DELETE FROM kb_chunks WHERE id IN (3, 2000)').run();
  db.prepare('UPDATE kb_chunks SET embedding=?, dim=6 WHERE id=4').run(blob(vector(6)));
  assertMatchesDatabase('changed after loading');

  const later = addChunk('a1', null);
  addChunk('b2', 6);
  assertMatchesDatabase('added');
  db.prepare('UPDATE kb_chunks SET embedding=?, dim=5 WHERE id=?').run(blob(vector(5)), later);
  assertMatchesDatabase('embedded later');
  db.prepare('UPDATE kb_chunks SET embedding=?, dim=5 WHERE id=10').run(blob(vector(5)));
  assertMatchesDatabase('re-indexed with another size');

  db.exec('BEGIN');
  db.prepare("DELETE FROM kb_chunks WHERE document_id='a1'").run();
  assertMatchesDatabase('not committed yet', readCommitted);
  db.exec('ROLLBACK');
  assertMatchesDatabase('rolled back');

  db.prepare("DELETE FROM kb_documents WHERE id='a2'").run();
  assertMatchesDatabase('document deleted');
  db.exec('VACUUM');
  addChunk('a3', 6);
  assertMatchesDatabase('after VACUUM');
  db.prepare("DELETE FROM workspaces WHERE id='a'").run();
  assert.deepEqual(nearestChunks({ workspaceId: 'a', query: vector(6), documents: null, limit: 5, above: -2 }), []);
  assertMatchesDatabase('workspace deleted');
});

const search = (word: string) => hybridSearch({ workspaceId: 'b', question: word, queryEmbedding: vector(6), topK: 20 });
const addText = (text: string) =>
  Number(
    db
      .prepare("INSERT INTO kb_chunks (document_id,workspace_id,ord,text,meta,embedding,dim) VALUES ('b1','b',0,?,'{}',?,6)")
      .run(text, blob(vector(6))).lastInsertRowid,
  );

test('the search thread sees each change at once, survives a crash, and clears applied changes', async () => {
  const id = addText('photosynthesis');
  assert.ok((await search('photosynthesis')).some((chunk) => chunk.chunkId === id));
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM kb_vector_changes').get() as { n: number }).n, 0);
  db.prepare('DELETE FROM kb_chunks WHERE id=?').run(id);
  assert.ok(!(await search('photosynthesis')).some((chunk) => chunk.chunkId === id));

  // Searches waiting when the thread dies are answered by its replacement, with current data.
  const later = addText('mitochondria');
  const waiting = Promise.all([search('mitochondria'), search('mitochondria')]);
  await searchThread.restart();
  for (const results of await waiting) assert.ok(results.some((chunk) => chunk.chunkId === later));
  const newest = addText('chlorophyll');
  assert.ok((await search('chlorophyll')).some((chunk) => chunk.chunkId === newest));
});

test('a search that fails reports why and does not stop later searches', async () => {
  await assert.rejects(hybridSearch({ workspaceId: 'b', question: null as unknown as string }), /toLowerCase|null/);
  assert.ok((await search('chlorophyll')).length > 0);
});

test('a backup is complete, hidden until finished, and allows writing meanwhile', async () => {
  const copying = createBackup('test');
  assert.equal(listBackups().length, 0);
  addText('written during the backup');
  const backup = await copying;
  assert.deepEqual(listBackups().map((entry) => entry.name), [backup.name]);
  const copy = new DatabaseSync(backupPath(backup.name), { readOnly: true });
  assert.equal((copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM kb_chunks WHERE text='chlorophyll'").get()!.n, 1);
  copy.close();
});

test('backups requested together all succeed, each in its own file', async () => {
  const backups = await Promise.all([createBackup('twin'), createBackup('twin'), createBackup('twin')]);
  assert.equal(new Set(backups.map((backup) => backup.name)).size, 3);
  for (const backup of backups) {
    const copy = new DatabaseSync(backupPath(backup.name), { readOnly: true });
    assert.equal((copy.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check, 'ok');
    copy.close();
  }
});
