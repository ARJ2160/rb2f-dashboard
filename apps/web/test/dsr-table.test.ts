import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { retailColumns, retailMetrics } from '@dash/shared';
import { MetricsTable } from '@/features/retail/sales';

for (const market of ['flipkart', 'myntra'] as const) {
  test(market + ' renders dated DSR values, keeping zero distinct from missing data', () => {
    const columns = retailColumns(market, true);
    const sales = {
      sales: 400,
      units: 4,
      netSales: 300,
      netUnits: 3,
      returned: 1,
      cancelled: 0,
      trafficImpr: 1000,
      trafficClicks: 50,
    };
    const day = retailMetrics({
      ...sales,
      spend: 20,
      adSales: 100,
      adUnits: 2,
      impressions: 500,
      clicks: 10,
    });
    const total = retailMetrics({ sales: 800, spend: 80, adSales: 400, impressions: 1500 });
    const html = renderToStaticMarkup(
      createElement(MetricsTable, {
        label: 'Date',
        columns,
        total,
        rows: [
          { key: '05 Jan 2026', metrics: day },
          { key: '04 Jan 2026', metrics: retailMetrics(sales) },
        ],
      })
    );
    const rows = [...html.matchAll(/<tbody>(.*?)<\/tbody>/gs)][0]![1]!.split('</tr>');
    const cells = (row: string) =>
      [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => m[1]!.replace(/<[^>]*>/g, '').trim());
    const expected = ['400.00', '4', '100.00'];
    if (market === 'flipkart') expected.push('300.00', '3', '1', '0', '1,000', '50', '5.00%');
    expected.push('20.00', '100.00', '2', '500', '10', '2.00%', '2.00', '20.00%', '20.00%', '5.00%', '5.00');
    assert.deepEqual(cells(rows[0]!), expected);
    assert.deepEqual(cells(rows[1]!).slice(-11), Array(11).fill('—'));
  });
}
