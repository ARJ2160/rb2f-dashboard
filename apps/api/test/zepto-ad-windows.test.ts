import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickAdWindows, type AdWindow } from '#api/marketplaces/zepto/ad-windows';

const w = (from: string, to: string, channel = 'sp'): AdWindow => ({ channel, from, to });
const sorted = (xs: ReturnType<typeof pickAdWindows>) =>
  [...xs].sort((a, b) => a.channel.localeCompare(b.channel) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

test('a window fully inside the range is used whole', () => {
  assert.deepEqual(pickAdWindows([w('2026-10-07', '2026-10-10')], '2026-10-01', '2026-10-31'), [
    { channel: 'sp', from: '2026-10-07', to: '2026-10-10', weight: 1 },
  ]);
});

test('a single-day file over a single-day range is exact', () => {
  assert.deepEqual(pickAdWindows([w('2026-12-07', '2026-12-07')], '2026-12-07', '2026-12-07'), [
    { channel: 'sp', from: '2026-12-07', to: '2026-12-07', weight: 1 },
  ]);
});

test('a wider window that only partly overlaps is prorated instead of dropped to 0', () => {
  // 07–10 Oct viewed against a whole-October export: 4 of 31 days.
  assert.deepEqual(pickAdWindows([w('2026-10-01', '2026-10-31')], '2026-10-07', '2026-10-10'), [
    { channel: 'sp', from: '2026-10-01', to: '2026-10-31', weight: 4 / 31 },
  ]);
});

test('monthly + daily uploads: the month view uses the monthly file whole, no double count', () => {
  const ws = [w('2026-10-01', '2026-10-31'), w('2026-10-07', '2026-10-07'), w('2026-10-08', '2026-10-08')];
  assert.deepEqual(pickAdWindows(ws, '2026-10-01', '2026-10-31'), [
    { channel: 'sp', from: '2026-10-01', to: '2026-10-31', weight: 1 },
  ]);
});

test('monthly + daily uploads: a short range prefers the exact daily files', () => {
  const ws = [w('2026-10-01', '2026-10-31'), w('2026-10-07', '2026-10-07'), w('2026-10-08', '2026-10-08')];
  assert.deepEqual(sorted(pickAdWindows(ws, '2026-10-07', '2026-10-10')), [
    { channel: 'sp', from: '2026-10-01', to: '2026-10-31', weight: 2 / 31 }, // 9th + 10th have no daily file
    { channel: 'sp', from: '2026-10-07', to: '2026-10-07', weight: 1 },
    { channel: 'sp', from: '2026-10-08', to: '2026-10-08', weight: 1 },
  ]);
});

test('overlapping windows of equal length split their shared days, never double count', () => {
  const ws = [w('2026-11-01', '2026-11-14'), w('2026-11-08', '2026-11-21')];
  assert.deepEqual(sorted(pickAdWindows(ws, '2026-11-01', '2026-11-21')), [
    { channel: 'sp', from: '2026-11-01', to: '2026-11-14', weight: 1 },
    { channel: 'sp', from: '2026-11-08', to: '2026-11-21', weight: 7 / 14 },
  ]);
});

test('channels are resolved independently', () => {
  const ws = [w('2026-10-01', '2026-10-31', 'sp'), w('2026-10-07', '2026-10-07', 'sb')];
  assert.deepEqual(sorted(pickAdWindows(ws, '2026-10-07', '2026-10-07')), [
    { channel: 'sb', from: '2026-10-07', to: '2026-10-07', weight: 1 },
    { channel: 'sp', from: '2026-10-01', to: '2026-10-31', weight: 1 / 31 },
  ]);
});

test('no overlap, malformed windows and inverted ranges yield nothing', () => {
  assert.deepEqual(pickAdWindows([w('2026-09-01', '2026-09-30')], '2026-10-01', '2026-10-31'), []);
  assert.deepEqual(pickAdWindows([w('2026-10-10', '2026-10-01')], '2026-10-01', '2026-10-31'), []);
  assert.deepEqual(pickAdWindows([w('2026-10-01', '2026-10-31')], '2026-10-31', '2026-10-01'), []);
});
