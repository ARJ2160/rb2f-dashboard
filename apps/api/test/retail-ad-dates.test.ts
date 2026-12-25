import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectWindows } from '#api/marketplaces/retail/performance';
import { detectFlipkart, parseCampaign as flipkart, parseAdFsn, parseEarnMore } from '#api/marketplaces/flipkart/ingest';
import { readFlipkartWorkbook } from '#api/marketplaces/flipkart/sheet-reader';
import { parseCampaign as myntra, parseProduct } from '#api/marketplaces/myntra/ingest';
import { readMyntraWorkbook } from '#api/marketplaces/myntra/sheet-reader';

const file = 'campaign_20261201_20261220.csv';

const args = ['test', '2026-12-01', '2026-12-20'] as const;
const fk = (csv: string) => readFlipkartWorkbook(Buffer.from(csv), file)[0]!;
const my = (csv: string) => readMyntraWorkbook(Buffer.from(csv), file)[0]!;

test('Flipkart DSR uses the reporting date, ignores repeated headers and combines only same-day campaigns', () => {
  const header = 'Date,Campaign ID,Campaign Name,Date,Ad spends,Views,Clicks,Total Units sold,Total Revenue';
  const s = fk(
    [
      header,
      "2026-12-01,1,Launch,01 Dec '26 - Till budget ends,30,500,10,1,70",
      "2026-12-01,1,Launch,01 Dec '26 - Till budget ends,2,50,2,2,15",
      header.replace('Date', '2026-12-02'),
      "2026-12-02,1,Launch,01 Dec '26 - Till budget ends,50,600,25,3,100",
    ].join('\n')
  );
  const { records } = flipkart(s, ...args);
  assert.deepEqual(
    records.map((r) => [r.periodFrom, r.periodTo, r.spend, r.impressions, r.clicks, r.adSales]),
    [
      ['2026-12-01', '2026-12-01', 32, 550, 12, 85],
      ['2026-12-02', '2026-12-02', 50, 600, 25, 100],
    ]
  );
});

test('Flipkart counts Total Units sold and keeps a campaign schedule without reporting dates as a summary', () => {
  const s = fk("Campaign Name,Date,Ad spends,Total Units sold\nLaunch,01 Dec '26 - Till budget ends,30,6");
  const { records } = flipkart(s, ...args);
  assert.deepEqual(
    records.map((r) => [r.periodFrom, r.periodTo, r.adUnits]),
    [['2026-12-01', '2026-12-20', 6]]
  );
});

test('Myntra keeps December 21 separate from the declared December 1-20 window, even with Excel dates', () => {
  const s = my(
    'Date,Campaign Name,Spend,Impressions,Clicks,Units Sold,Revenue\n46376,Launch,20.25,30,4,2,40\n46377,Launch,15,25,3,1,30'
  );
  const { records, warnings } = myntra(s, ...args);
  assert.deepEqual(
    records.map((r) => [r.periodFrom, r.periodTo, r.spend, r.impressions, r.adSales, r.adUnits]),
    [
      ['2026-12-20', '2026-12-20', 20.25, 30, 40, 2],
      ['2026-12-21', '2026-12-21', 15, 25, 30, 1],
    ]
  );
  assert.match(warnings.join(' '), /2026-12-21/);
});

test('invalid dates in a dated file cannot turn into an overlapping period total', () => {
  const s = my('Date,Campaign Name,Spend\n20/12/2026,Launch,5\n31/11/2026,Launch,400\n,Launch,500');
  const p = myntra(s, ...args);
  assert.deepEqual(
    p.records.map((r) => [r.periodFrom, r.spend]),
    [['2026-12-20', 5]]
  );
  assert.match(p.warnings.join(' '), /2 .*skip/i);
});

test('both DSR product sources also retain daily rows', () => {
  const csv = 'Date,Campaign Name,FSN,Spend\n2026-12-01,Launch,F1,5\n2026-12-02,Launch,F1,8';
  for (const p of [parseAdFsn(fk(csv), ...args), parseProduct(my(csv.replace('FSN', 'Style ID')), ...args)]) {
    assert.deepEqual(
      p.records.map((r) => [r.periodFrom, r.periodTo, r.spend]),
      [
        ['2026-12-01', '2026-12-01', 5],
        ['2026-12-02', '2026-12-02', 8],
      ]
    );
  }
});

test('undated ads remain a single summary and repeated campaign rows add once', () => {
  const csv = 'Campaign Name,Spend\nLaunch,20\nLaunch,30';
  for (const p of [myntra(my(csv), ...args), flipkart(fk(csv), ...args)]) {
    assert.deepEqual(
      p.records.map((r) => [r.periodFrom, r.periodTo, r.spend]),
      [['2026-12-01', '2026-12-20', 50]]
    );
  }
});

test('Flipkart Earn More reads Product Id and signed final sales by order date', () => {
  const s = fk(
    [
      'Product Id,SKU ID,Order Date,Gross Units,GMV,Cancellation Units,Return Units,Final Sale Units,Final Sale Amount',
      'ABC1234567890XYZ,S1,2026-12-01,4,800,1,1,2,400',
      'ABC1234567890XYZ,S1,2026-12-02,0,0,0,1,-1,-200',
    ].join('\n')
  );
  assert.equal(detectFlipkart(s), 'fk_earn_more');
  const { records } = parseEarnMore(s, 'test');
  assert.deepEqual(
    records.map((r) => [r.date, r.fsn, r.returnsUnits, r.cancellationsUnits, r.netUnits, r.netRevenue]),
    [
      ['2026-12-01', 'ABC1234567890XYZ', 1, 1, 2, 400],
      ['2026-12-02', 'ABC1234567890XYZ', 1, 0, -1, -200],
    ]
  );
});

test('a summary cannot hide a full set of ad days, and partial days never double count it', () => {
  const summary = { from: '2026-12-01', to: '2026-12-02' };
  const one = { from: '2026-12-01', to: '2026-12-01' };
  const two = { from: '2026-12-02', to: '2026-12-02' };
  assert.deepEqual(selectWindows([summary, one, two], [], 'ad', true), [one, two]);
  assert.deepEqual(selectWindows([summary, one, one], [], 'ad', true), [summary]);
});
