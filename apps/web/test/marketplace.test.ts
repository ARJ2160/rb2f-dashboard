import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tabsFor } from '@/features/retail/dashboard';
import { gcsIngestChunked } from '@/features/ingestion/api';

test('only applicable analysis tabs follow the four shared reports', () => {
  const common = ['summary', 'dsr', 'dur', 'category'];
  const tabs = (market: Parameters<typeof tabsFor>[0]) => tabsFor(market).map((t) => t.id);
  assert.deepEqual(tabs('flipkart'), [...common, 'placements', 'search']);
  assert.deepEqual(tabs('myntra'), [...common, 'placements', 'search']);
  assert.deepEqual(tabs('nykaa'), [...common, 'placements']);
  assert.deepEqual(tabs('firstcry'), [...common, 'search']);
  assert.deepEqual(tabs('meesho'), common);
});

test('Flipkart ad summaries upload one at a time, then sync once', async () => {
  const original = globalThis.fetch;
  const calls: string[][] = [];
  const types = [
    'traffic',
    'earn_more',
    'campaign',
    'consolidated_fsn',
    'placement',
    'search_term',
    'keyword',
  ];
  const files = types.map((type) => new File(['report'], type + '.csv'));
  const assignments = files.map((f, i) => ({
    filename: f.name,
    marketplace: 'flipkart' as const,
    reportType: types[i]!,
  }));
  try {
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/sync')) {
        calls.push(['sync']);
        return Response.json({ state: 'running' });
      }
      const body = init?.body;
      assert.ok(body instanceof FormData);
      const rows = JSON.parse(String(body.get('assignments')));
      calls.push(rows.map((a: { reportType: string }) => a.reportType));
      return Response.json({ files: [{ status: 'uploaded' }] });
    };
    await gcsIngestChunked('test', '2026-12-01', '2026-12-07', assignments, files);
    assert.deepEqual(calls, [types.slice(0, 2), ...types.slice(2).map((t) => [t]), ['sync']]);
  } finally {
    globalThis.fetch = original;
  }
});
