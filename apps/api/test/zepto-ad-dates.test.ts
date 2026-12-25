import assert from 'node:assert/strict';
import { test } from 'node:test';

import { adDateReader } from '#api/marketplaces/zepto/ad-dates';
import { parseCampaign } from '#api/marketplaces/zepto/ingest';
import type { Sheet } from '#api/marketplaces/zepto/sheet-reader';

// Excel serial for a calendar date (1900 system).
const serial = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25569;

test('Zepto text dates are month-first by default (07-01-2026 = 1 July)', () => {
  const read = adDateReader(['07-01-2026', '07-02-2026'], null);
  assert.equal(read('07-01-2026'), '2026-07-01');
});

test('a day > 12 in the first part switches to day-first', () => {
  const read = adDateReader(['13-07-2026', '01-07-2026'], null);
  assert.equal(read('01-07-2026'), '2026-07-01');
});

test('Excel-mangled cells (1 July saved as 7 Jan) are swapped back via the upload window', () => {
  const read = adDateReader([serial('2026-01-07')], ['2026-07-01', '2026-07-07']);
  assert.equal(read(serial('2026-01-07')), '2026-07-01');
});

test('a single 6 Dec cell saved as 12 Jun is swapped back via the window', () => {
  const read = adDateReader([serial('2026-06-12')], ['2026-12-06', '2026-12-06']);
  assert.equal(read(serial('2026-06-12')), '2026-12-06');
});

test('without a usable window, a "same day across consecutive months" run is recognised as swapped', () => {
  const cells = ['2026-01-07', '2026-02-07', '2026-03-07', '2026-04-07'].map(serial);
  const read = adDateReader(cells, ['2026-12-01', '2026-12-14']);
  assert.deepEqual(cells.map(read), ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04']);
});

test('month-first text left behind by Excel proves the converted cells are swapped', () => {
  const read = adDateReader([serial('2026-01-07'), '07-13-2026'], null);
  assert.equal(read(serial('2026-01-07')), '2026-07-01');
  assert.equal(read('07-13-2026'), '2026-07-13');
});

test('genuine real dates are left alone', () => {
  const read = adDateReader([serial('2026-07-01'), serial('2026-07-02')], ['2026-07-01', '2026-07-07']);
  assert.equal(read(serial('2026-07-02')), '2026-07-02');
});

const sheet = (rows: unknown[][]): Sheet => ({
  fileName: 'x.csv',
  sheetName: 's',
  headers: ['date', 'campaignname', 'campaigntype', 'spend', 'revenue'],
  rows,
});

test('a dated campaign export keeps one row per day per campaign (no overwrite)', () => {
  const s = sheet([
    ['07-01-2026', 'A', 'AUCTION_UP_SELL', 100, 400],
    ['07-02-2026', 'A', 'AUCTION_UP_SELL', 200, 800],
    [null, null, null, null, null],
  ]);
  const read = adDateReader(s.rows.map((r) => r[0]), ['2026-07-01', '2026-07-07']);
  const p = parseCampaign(s, 'p', 'sp', '2026-07-01', '2026-07-07', (r) => read(r[0]));
  assert.deepEqual(
    p.records.map((r) => [r.periodFrom, r.periodTo, r.spend]),
    [
      ['2026-07-01', '2026-07-01', 100],
      ['2026-07-02', '2026-07-02', 200],
    ]
  );
  assert.deepEqual(p.warnings, []);
});

test('an undated period total sums duplicate campaign rows instead of keeping the last one', () => {
  const s: Sheet = { ...sheet([]), headers: ['campaignname', 'campaigntype', 'spend', 'revenue'], rows: [['A', 'PCA', 100, 1], ['A', 'PCA', 50, 2]] };
  const p = parseCampaign(s, 'p', 'sb', '2026-12-07', '2026-12-07');
  assert.equal(p.records.length, 1);
  assert.equal(p.records[0]!.spend, 150);
  assert.equal(p.records[0]!.periodFrom, '2026-12-07');
});
