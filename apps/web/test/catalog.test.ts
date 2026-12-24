import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKETPLACES } from '@dash/shared';
import { findReportType, reportTypesForMarketplace } from '@dash/shared/report-catalog';
import { CATALOG } from '../features/ingestion/catalog';

test('every upload slot resolves to the correct marketplace and report', () => {
  for (const market of MARKETPLACES) {
    const reports = reportTypesForMarketplace(market);
    assert.equal(new Set(reports.map((r) => r.id)).size, reports.length, market);
    const keys = new Set<string>();
    for (const slot of CATALOG[market].flatMap((g) => g.slots)) {
      assert.ok(!keys.has(slot.key), market + '/' + slot.key);
      keys.add(slot.key);
      assert.equal(
        findReportType(market, slot.reportType)?.marketplace,
        market,
        market + '/' + slot.reportType
      );
    }
  }
});
