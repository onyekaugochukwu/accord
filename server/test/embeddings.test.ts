import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-embed-test-'));
delete process.env.ACCORD_DEFAULT_EMBEDDINGS;

const { db, defaultSettings } = await import('../src/db.js');
const { now } = await import('../src/util.js');
const { notationTerms, ftsTerms } = await import('../src/search-text.js');
const { getProviderConfig, providerSummary, saveProviderConfig } = await import('../src/ai/providers.js');
const { createKbDocument } = await import('../src/kb.js');
const { scheduleBackfill, embeddingStatus } = await import('../src/embedding-backfill.js');
const { loadTokenizer, encode, basicTokens } = await import('../src/ai/local-embed.js');

const ws = '44444444-4444-4444-8444-444444444444';
db.prepare('INSERT INTO workspaces (id,name,invite_code,settings,created_at) VALUES (?,?,?,?,?)').run(ws, 'Embed Academy', 'EMBEDCODE', JSON.stringify(defaultSettings), now());

test('statistics notation becomes words keyword search can find', () => {
  assert.deepEqual(notationTerms('is 0! really equal to 1?'), ['factorial']);
  assert.ok(notationTerms('what does P(A|B) mean').includes('conditional'));
  assert.ok(notationTerms('How do I use the z table to find P(Z < 1.25)?').includes('normal'));
  assert.ok(notationTerms('chance of at least one six').includes('complement'));
  assert.ok(notationTerms('what is x̄ here').includes('sample'));
  assert.deepEqual(notationTerms('Hello! how are you?'), [], 'an exclamation mark after a word is not a factorial');
  assert.deepEqual(notationTerms('what is a p-value'), []);
  assert.equal(ftsTerms('is 0! really equal to 1? why')[0], 'factorial');
});

test('embeddings: the built-in model is the default only where the server says so, and each workspace can choose', () => {
  assert.equal(getProviderConfig(ws, 'embedding'), null, 'without ACCORD_DEFAULT_EMBEDDINGS, no embeddings (keyword search)');
  assert.equal(providerSummary(ws, 'embedding'), null);
  process.env.ACCORD_DEFAULT_EMBEDDINGS = 'builtin';
  try {
    assert.equal(getProviderConfig(ws, 'embedding')?.provider, 'builtin');
    assert.equal(getProviderConfig(ws, 'embedding')?.model, 'bge-small-en-v1.5');
    assert.equal((providerSummary(ws, 'embedding') as { isDefault?: boolean }).isDefault, true);
    saveProviderConfig(ws, 'embedding', { provider: 'off', baseUrl: '', model: '' });
    assert.equal(getProviderConfig(ws, 'embedding'), null, 'an admin can turn embeddings off');
    saveProviderConfig(ws, 'embedding', { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'text-embedding-3-small', apiKey: 'sk-test' });
    assert.equal(getProviderConfig(ws, 'embedding')?.provider, 'openai', 'or choose an API');
    saveProviderConfig(ws, 'embedding', { provider: 'builtin', baseUrl: '', model: 'bge-small-en-v1.5' });
    assert.equal(getProviderConfig(ws, 'embedding')?.provider, 'builtin');
  } finally {
    delete process.env.ACCORD_DEFAULT_EMBEDDINGS;
  }
});

test('background embedding fills in old chunks, and redoes them when the model changes', async () => {
  saveProviderConfig(ws, 'embedding', { provider: 'off', baseUrl: '', model: '' });
  await createKbDocument({ workspaceId: ws, createdBy: 'test', title: 'Notes', sourceType: 'text',
    chunks: Array.from({ length: 40 }, (_, i) => ({ text: `passage number ${i} about weighted means` })) }, null);
  assert.equal(embeddingStatus(ws).embedded, 0);
  const done = async () => { for (let i = 0; i < 200; i++) { const s = embeddingStatus(ws); if (!s.running && s.embedded === s.total) return s; await new Promise((r) => setTimeout(r, 20)); } return embeddingStatus(ws); };

  saveProviderConfig(ws, 'embedding', { provider: 'mock', baseUrl: '', model: 'mock-embed-256' });
  scheduleBackfill(ws);
  const first = await done();
  assert.equal(first.embedded, 40);
  assert.equal(first.total, 40);

  saveProviderConfig(ws, 'embedding', { provider: 'mock', baseUrl: '', model: 'mock-embed-v2' });
  assert.equal(embeddingStatus(ws).embedded, 0, 'vectors from the old model no longer count');
  scheduleBackfill(ws);
  assert.equal((await done()).embedded, 40);
  const models = db.prepare('SELECT DISTINCT embedding_model AS m FROM kb_chunks WHERE workspace_id=?').all(ws) as { m: string }[];
  assert.deepEqual(models.map((r) => r.m), ['mock-embed-v2']);
});

test('built-in tokenizer: BERT lower-casing, accents, punctuation, word pieces and special tokens', () => {
  const vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]', 'what', 'does', 'p', '(', 'a', '|', 'b', ')', 'mean', 'cafe', 'un', '##aff', '##able', '!', '0'];
  const path = join(process.env.DATA_DIR!, 'tokenizer.json');
  writeFileSync(path, JSON.stringify({
    added_tokens: ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]'].map((content, id) => ({ id, content, special: true })),
    model: { type: 'WordPiece', unk_token: '[UNK]', continuing_subword_prefix: '##', max_input_chars_per_word: 100, vocab: Object.fromEntries(vocab.map((t, i) => [t, i])) },
  }));
  const tok = loadTokenizer(path);
  const ids = (s: string) => encode(tok, s).map((i) => vocab[i]);
  assert.deepEqual(ids('What does P(A|B) mean'), ['[CLS]', 'what', 'does', 'p', '(', 'a', '|', 'b', ')', 'mean', '[SEP]']);
  assert.deepEqual(ids('Café unaffable 0!'), ['[CLS]', 'cafe', 'un', '##aff', '##able', '0', '!', '[SEP]']);
  assert.deepEqual(ids('zebra [MASK]'), ['[CLS]', '[UNK]', '[MASK]', '[SEP]']);
  assert.deepEqual(basicTokens('日本\tx'), ['日', '本', 'x']);
  assert.equal(encode(tok, 'what '.repeat(2000)).length, 512, 'long passages are cut to 512 tokens');
});
