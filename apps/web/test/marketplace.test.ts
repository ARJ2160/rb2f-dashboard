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

test('a duplicate-date upload retries and starts sync only after confirmation', async () => {
  const original = globalThis.fetch;
  const file = new File(['report'], 'campaign.csv');
  const assignments = [{ filename: file.name, marketplace: 'zepto' as const, reportType: 'sp_campaign' }];
  const warning = {
    filename: file.name,
    objectName: file.name,
    size: file.size,
    status: 'date_conflict',
    message: 'This exact file already exists for 2026-12-23 to 2026-12-23.',
  };

  try {
    for (const confirmed of [false, true]) {
      const calls: string[] = [];
      globalThis.fetch = async (input, init) => {
        if (String(input).endsWith('/sync')) {
          calls.push('sync');
          return Response.json({ state: 'running' });
        }
        assert.ok(init?.body instanceof FormData);
        if (init.body.get('allowDuplicateDates') === 'true') {
          calls.push('confirmed upload');
          return Response.json({ files: [{ ...warning, status: 'uploaded' }] });
        }
        calls.push('date check');
        return Response.json({ files: [warning] });
      };
      const result = await gcsIngestChunked('eatopia', '2026-12-01', '2026-12-23', assignments, [file], {
        confirmDateConflicts: (conflicts) => {
          assert.deepEqual(conflicts, [warning]);
          return confirmed;
        },
      });
      assert.deepEqual(calls, confirmed ? ['date check', 'confirmed upload', 'sync'] : ['date check']);
      assert.equal(result.files[0]?.status, confirmed ? 'uploaded' : 'date_conflict');
    }
  } finally {
    globalThis.fetch = original;
  }
});
