import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildFilename, findReportType, objectName } from '#api/connectors/gcs/gcs-ingest';
import { detectZepto, parseCityAds } from '#api/marketplaces/zepto/ingest';
import { readZeptoWorkbook } from '#api/marketplaces/zepto/sheet-reader';

const header = 'CityName,BrandID,BrandName,Atc,Clicks,Cpm,Impressions,Orders,Other_skus,Revenue,Roas,Robas,Same_skus,Spend';
const sheet = (csv: string) => readZeptoWorkbook(Buffer.from(csv), 'city.csv')[0]!;

test('Zepto city ads preserve additive metrics and combine repeated city spellings', () => {
  const s = sheet([
    header,
    'delhi,b,Brand,0,1,1211,38,1,0,209,4.54,4.54,1,46',
    'DELHI,b,Brand,1,2,806,31,2,1,418,16.72,16.72,1,25',
    'pune,b,Brand,0,2,1231,13,0,0,0,0,0,0,16',
  ].join('\n'));
  assert.equal(detectZepto(s), 'zp_city');
  const { records, warnings } = parseCityAds(s, 'p', 'sb', '2026-06-22', '2026-06-22');
  assert.deepEqual(warnings, []);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], {
    profileId: 'p', periodFrom: '2026-06-22', periodTo: '2026-06-22', channel: 'sb', city: 'Delhi',
    spend: 71, asales: 627, aunits: 3, atc: 1, clicks: 3, impressions: 69, sameSkus: 2, otherSkus: 1,
  });
  assert.equal(records[1]!.asales, 0);
});

test('Zepto city ads keep dated rows separate and warn about missing cities and dates', () => {
  const s = sheet('Date,City Name,Impressions,Revenue,Spend\n2026-06-21,Pune,1,50,10\n2026-06-22,Pune,2,60,12\n2026-06-22,,3,80,14\n,Pune,4,90,16');
  assert.equal(detectZepto(s), 'zp_city');
  const r = parseCityAds(s, 'p', 'sp', '', '', (row) => row[0] ? String(row[0]) : null);
  assert.deepEqual(r.records.map(x => [x.periodFrom, x.periodTo, x.spend]), [
    ['2026-06-21', '2026-06-21', 10],
    ['2026-06-22', '2026-06-22', 12],
  ]);
  assert.equal(r.warnings.length, 2);
});

test('Zepto city detection leaves other reports and incomplete files alone', () => {
  for (const [columns, type] of [
    ['Sales Date,SKU ID,City,Quantity', 'zp_sales'],
    ['City,SKU Code,SKU Sub Category,Units', 'zp_inventory'],
    ['CityName,CampaignName,CampaignType,Spend,Revenue,Impressions', 'zp_campaign'],
    ['CityName,ProductID,ProductName,Spend,Revenue,Impressions', 'zp_product'],
    ['CityName,KeywordName,Spend,Revenue,Impressions', 'zp_keyword'],
    ['CityName,Revenue,Impressions', 'unknown'],
  ] as const) assert.equal(detectZepto(sheet(columns)), type);
});

test('Zepto city upload slots keep the channel and reporting dates in the bucket path', () => {
  for (const [channel, folder] of [['sb', 'sponsored_brands'], ['sp', 'sponsored_products']]) {
    const id = channel + '_city';
    const report = findReportType('zepto', id)!;
    const name = buildFilename('demo', id, '2026-06-22', '2026-06-22', 'city.csv');
    assert.equal(objectName('demo', report, name), 'demo/zepto/' + folder + '/city/demo_' + id + '_20260622_20260622.csv');
  }
});
