import assert from 'node:assert/strict';
import { retailColumns, type RetailPerformance } from '@dash/shared';

export const markets = ['flipkart', 'myntra'] as const;
type Market = (typeof markets)[number];

export function sampleReports(market: Market): Record<string, string> {
  const campaign = [
    'Date,Campaign Name,Spend,Impressions,Clicks,Ad Units,Ad Sales',
    '2026-01-04,Launch,20,500,10,2,100',
    '2026-01-05,Launch,60,1000,20,5,300',
  ].join('\n');
  if (market === 'flipkart') {
    return {
      traffic:
        'Date,FSN,Revenue,Units,Overall Impressions,Overall Clicks\n2026-01-04,P1,400,4,1000,50\n2026-01-05,P1,1200,6,2000,100',
      earn_more:
        'Date,FSN,Returns,Cancellations,Net Revenue,Net Units\n2026-01-04,P1,1,0,300,3\n2026-01-05,P1,0,2,800,4',
      campaign,
    };
  }
  return {
    total_sales:
      'Date,Style ID,State,Total Sales,Total Units\n2026-01-04,P1,Goa,400,4\n2026-01-05,P1,Goa,1200,6',
    campaign,
  };
}

export async function checkDaily(
  market: Market,
  profileId: string,
  request: (path: string) => Promise<unknown>
) {
  const get = async (from: string) => {
    const params = new URLSearchParams({ profileId, from, to: '2026-01-05' });
    return (await request('/' + market + '/dashboard/performance?' + params)) as RetailPerformance;
  };
  const result = await get('2026-01-04');
  assert.deepEqual(
    result.daily.map((d) => d.key),
    ['2026-01-05', '2026-01-04']
  );
  const expected: Record<string, number>[] = [
    {
      sales: 1200,
      units: 6,
      asp: 200,
      netSales: 800,
      netUnits: 4,
      returned: 0,
      cancelled: 2,
      trafficImpr: 2000,
      trafficClicks: 100,
      trafficCtr: 5,
      spend: 60,
      adSales: 300,
      adUnits: 5,
      impressions: 1000,
      clicks: 20,
      ctrPct: 2,
      cpc: 3,
      crPct: 25,
      acosPct: 20,
      tacosPct: 5,
      roas: 5,
    },
    {
      sales: 400,
      units: 4,
      asp: 100,
      netSales: 300,
      netUnits: 3,
      returned: 1,
      cancelled: 0,
      trafficImpr: 1000,
      trafficClicks: 50,
      trafficCtr: 5,
      spend: 20,
      adSales: 100,
      adUnits: 2,
      impressions: 500,
      clicks: 10,
      ctrPct: 2,
      cpc: 2,
      crPct: 20,
      acosPct: 20,
      tacosPct: 5,
      roas: 5,
    },
  ];
  const columns = retailColumns(market, true);
  for (const [i, row] of result.daily.entries()) {
    const values = expected[i]!;
    for (const { key } of columns) {
      const label = market + ' ' + row.key + ' ' + key;
      assert.ok(Object.hasOwn(values, key), label);
      assert.equal(row.metrics[key], values[key], label);
    }
  }
  assert.equal(result.total.sales, 1600);
  assert.equal(result.total.spend, 80);
  assert.equal(result.total.adSales, 400);
  assert.equal(result.total.impressions, 1500);
  assert.equal(result.total.cpc, 80 / 30);
  const oneDay = await get('2026-01-05');
  assert.deepEqual(oneDay.daily, [result.daily[0]!]);
  assert.deepEqual(oneDay.total, result.daily[0]!.metrics);
  console.log(market, columns.length, 'DSR columns, totals and date filter verified');
}
