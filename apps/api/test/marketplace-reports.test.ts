import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retailMetrics } from '@dash/shared';
import { exportPeriod } from '#api/marketplaces/retail/imports';
import { selectWindows } from '#api/marketplaces/retail/performance';
import { readFlipkartWorkbook } from '#api/marketplaces/flipkart/sheet-reader';
import { detectFlipkart, parseSearchTerm, parseTraffic } from '#api/marketplaces/flipkart/ingest';
import { readMyntraWorkbook } from '#api/marketplaces/myntra/sheet-reader';
import { detectMyntra, parseSalesSummary } from '#api/marketplaces/myntra/ingest';
import { readMeeshoWorkbook } from '#api/marketplaces/meesho/sheet-reader';
import { detectMeesho, parseOrders } from '#api/marketplaces/meesho/ingest';
import { readNykaaWorkbook } from '#api/marketplaces/nykaa/sheet-reader';
import { detectNykaa } from '#api/marketplaces/nykaa/ingest';
import { readFirstcryWorkbook } from '#api/marketplaces/firstcry/sheet-reader';
import { detectFirstcry } from '#api/marketplaces/firstcry/ingest';

const file = 'brand_20261201_20261207.csv';
const csv = (text: string) => Buffer.from(text);

test('summary dates must be known and ordered, and cannot default to the sync date', () => {
  assert.deepEqual(exportPeriod(file, {}), ['2026-12-01', '2026-12-07']);
  assert.throws(() => exportPeriod('campaign.csv', {}));
  assert.throws(() => exportPeriod('campaign.csv', { from: '2026-12-08', to: '2026-12-01' }));
});

test('overlapping summaries count once and separate windows stay additive', () => {
  const wide = { from: '2026-12-01', to: '2026-12-07' };
  const weekTwo = { from: '2026-12-08', to: '2026-12-14' };
  const notes: string[] = [];
  const selected = selectWindows(
    [{ from: '2026-12-03', to: '2026-12-05' }, wide, wide, weekTwo],
    notes,
    'ad'
  );
  assert.deepEqual(selected, [wide, wide, weekTwo]);
  assert.match(notes.join(' '), /overlapping/);
});

test('combined Flipkart traffic stays distinct from paid impressions', () => {
  const [sheet] = readFlipkartWorkbook(
    csv('Date,ASIN,Gross Revenue,Units,Overall Impressions,Overall Clicks\n2026-12-01,F1,800,4,500,32'),
    file
  );
  assert.ok(sheet);
  assert.equal(detectFlipkart(sheet), 'fk_traffic');
  assert.equal(parseTraffic(sheet, 'test').records[0]?.impressionsTotal, 500);
  const metrics = retailMetrics({
    trafficImpr: 500,
    trafficClicks: 32,
    impressions: 100,
    clicks: 10,
    adSales: 0,
    spend: 30,
  });
  assert.equal(metrics.trafficCtr, 6.4);
  assert.equal(metrics.ctrPct, 10);
  assert.equal(metrics.acosPct, null);
  assert.equal(metrics.roas, 0);
  assert.equal(metrics.tacosPct, null);
});

test('search terms retain separate campaigns without IDs and fold repeated matches', () => {
  const [s] = readFlipkartWorkbook(
    csv(
      'Campaign,Search Term,Keyword,Clicks,Spend\nOne,shoes,shoe,3,20\nTwo,Shoes,shoe,2,10\nOne,shoes,lace,1,5'
    ),
    file
  );
  assert.ok(s);
  assert.equal(detectFlipkart(s), 'fk_ad_search_term');
  const { records } = parseSearchTerm(s, 'test', ...exportPeriod(file, {}));
  assert.deepEqual(
    records.map((r) => [r.campaignName, r.clicks, r.spend]),
    [
      ['One', 4, 25],
      ['Two', 2, 10],
    ]
  );
});

test('Myntra totals without style or day keep their original window and state', () => {
  const [s] = readMyntraWorkbook(
    csv('State,Total Sales,Total Units\nGoa,1100,4\nGoa,200,1\nGrand Total,1300,5'),
    file
  );
  assert.ok(s);
  assert.equal(detectMyntra(s), 'my_total_sales');
  assert.deepEqual(parseSalesSummary(s, 'test', {}), [
    {
      profileId: 'test',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-07',
      styleId: '',
      category: '',
      state: 'Goa',
      units: 5,
      revenue: 1300,
    },
  ]);
});

test('platform volume and SOV exports can include impressions without becoming paid search', () => {
  const [terms] = readMyntraWorkbook(csv('Search Term,Search Volume,Impressions\nshoes,20000,400'), file);
  const [share] = readNykaaWorkbook(csv('SKU,SKU SOV,Impressions\nP1,20,100'), file);
  assert.equal(detectMyntra(terms!), 'my_top_search_terms');
  assert.equal(detectNykaa(share!), 'nk_sku_sov');
  const [keyword] = readFirstcryWorkbook(csv('Keyword,Ad Spend,Clicks\nshoes,200,12'), file);
  assert.equal(detectFirstcry(keyword!), 'fc_perf_keyword');
});

test('Meesho counts only delivered orders toward net totals', () => {
  const [s] = readMeeshoWorkbook(
    csv(
      'Order Date,Supplier SKU,Status,Quantity,Order Amount\n2026-12-07,P1,Delivered,2,1200\n2026-12-07,P1,Shipped,2,1200\n2026-12-07,P1,Undelivered,1,600\n2026-12-07,P1,RTO,1,600'
    ),
    file
  );
  assert.equal(detectMeesho(s!), 'me_orders');
  const { records } = parseOrders(s!, 'test');
  assert.equal(records[0]?.netUnits, 2);
  assert.equal(records[0]?.netRevenue, 1200);
  assert.equal(records[0]?.rtoUnits, 1);
});
