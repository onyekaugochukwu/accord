import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanDomains, webSearchFor } from '../src/ai/websearch.js';

const base = (extra: Record<string, unknown> = {}) => ({ provider: 'searxng', baseUrl: 'http://x', model: '', apiKey: '', extra }) as any;
const rules = (over: Partial<{ mode: 'default' | 'off' | 'on'; domains: string[]; dailyLimit: number }> = {}) => ({ mode: 'default' as const, domains: [], dailyLimit: 0, ...over });

test('no search service means no web search, whatever the rules', () => {
  assert.equal(webSearchFor(null, rules({ mode: 'on' }), 0).reason, 'no-provider');
});

test('channels follow the workspace default, or turn search off or on', () => {
  assert.ok(webSearchFor(base(), rules(), 0).config, 'on by default when the workspace has it on');
  assert.equal(webSearchFor(base({ enabled: false }), rules(), 0).reason, 'off');
  assert.equal(webSearchFor(base(), rules({ mode: 'off' }), 0).reason, 'off');
  assert.ok(webSearchFor(base({ enabled: false }), rules({ mode: 'on' }), 0).config, 'a channel can turn it on');
});

test('a channel’s sites narrow the workspace’s list and can’t widen it', () => {
  assert.deepEqual(webSearchFor(base(), rules({ domains: ['khanacademy.org'] }), 0).config!.extra.allowlist, ['khanacademy.org']);
  const narrowed = webSearchFor(base({ allowlist: ['edu', 'openstax.org'] }), rules({ domains: ['mit.edu', 'random.com'] }), 0);
  assert.deepEqual(narrowed.config!.extra.allowlist, ['mit.edu']);
  assert.equal(webSearchFor(base({ allowlist: ['openstax.org'] }), rules({ domains: ['random.com'] }), 0).reason, 'no-common-site');
  assert.deepEqual(webSearchFor(base({ allowlist: ['openstax.org'] }), rules(), 0).config!.extra.allowlist, ['openstax.org']);
});

test('the daily cap stops searching once reached', () => {
  assert.ok(webSearchFor(base(), rules({ dailyLimit: 3 }), 2).config);
  assert.equal(webSearchFor(base(), rules({ dailyLimit: 3 }), 3).reason, 'limit');
  assert.ok(webSearchFor(base(), rules({ dailyLimit: 0 }), 999).config, '0 means no cap');
});

test('sites are cleaned to bare host names', () => {
  assert.deepEqual(cleanDomains(['https://www.Example.org/path?q=1', 'openstax.org', 'not a site', 'openstax.org', 42]), ['example.org', 'openstax.org']);
});
