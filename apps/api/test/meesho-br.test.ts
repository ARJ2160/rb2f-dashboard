import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { readMeeshoWorkbook } from '#api/marketplaces/meesho/sheet-reader';
import { detectMeesho, parseBr, parseOrders } from '#api/marketplaces/meesho/ingest';

const headers = [
  'Reason for Credit Entry',
  'Sub Order No',
  'Catalog ID',
  'Order Date',
  'Order source',
  'Customer State',
  'Product Name',
  'SKU',
  'Size',
  'Quantity',
  'Supplier Listed Price (Incl. GST + Commission)',
  'Supplier Discounted Price (Incl GST and Commision)',
  'Packet Id',
  'Brand Catageory',
];

function sheet(lines: unknown[][], filename = 'br/brand_br_20261101_20261210.xlsx') {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...lines]), 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return readMeeshoWorkbook(buf, filename)[0]!;
}

test('Meesho credit-entry BR accepts the native headers, ignores lookup-only rows and preserves SKU', () => {
  const s = sheet([
    [
      'DELIVERED',
      'line1',
      987,
      46327,
      'Ad order',
      'Tamilnadu',
      'Lotion',
      '0004',
      'Free Size',
      2,
      450,
      400,
      null,
      'Skin',
    ],
    [
      'CANCELLED',
      'line2',
      987,
      46327,
      null,
      'Tamil Nadu',
      'Lotion',
      '0004',
      'Free Size',
      1,
      450,
      null,
      null,
      0,
    ],
    [
      'RTO_COMPLETE',
      'line3',
      987,
      46327,
      null,
      'tamil nadu',
      'Lotion',
      '0004',
      'Free Size',
      1,
      450,
      0,
      null,
      'Skin',
    ],
    ['SHIPPED', 'line1', 987, 46328, null, 'Goa', 'Other', 7, 'Free Size', 1, 450, 400, null, 0],
    ...Array.from({ length: 200 }, () => [...Array(13).fill(null), 0]),
  ]);
  assert.equal(detectMeesho(s), 'me_br');
  assert.equal(s.rows.length, 4);
  const p = parseBr(s, 'p');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.dates, ['2026-11-01', '2026-11-02']);
  assert.deepEqual(p.records[0], {
    profileId: 'p',
    sku: '0004',
    title: 'Lotion',
    date: '2026-11-01',
    state: 'Tamil Nadu',
    category: 'Skin',
    units: 4,
    revenue: 1250,
    netRevenue: 800,
    netUnits: 2,
    cancelledUnits: 1,
    rtoUnits: 1,
    returnedUnits: 0,
  });
  assert.equal(p.records[1]?.sku, '7');
  assert.equal(p.records[1]?.category, '');
  assert.equal(p.records[1]?.netUnits, 0);
});

test('Meesho can route an explicitly named Orders file with BR-style columns to the net feed', () => {
  const s = sheet(
    [
      ['DELIVERED', 'a', 123, 46327, null, 'Goa', 'Kit', 'X', 'M', 2, 80, 60],
      ['RETURNED', 'b', 123, 46327, null, 'Goa', 'Kit', 'X', 'M', 1, 80, 60],
    ],
    'orders/brand_orders_20261101_20261130.xlsx'
  );
  assert.equal(detectMeesho(s), 'me_orders');
  const row = parseOrders(s, 'p').records[0]!;
  assert.equal(row.netRevenue, 120);
  assert.equal(row.returnedUnits, 1);
  assert.equal(row.deliveredUnits, 2);
});

test('Meesho BR with an Order Status column still reports gross alongside delivered units', () => {
  const s = readMeeshoWorkbook(
    Buffer.from('Order Date,SKU,Order Status,Quantity,Revenue\n2026-11-02,P1,Cancelled,2,170'),
    'br/month.csv'
  )[0]!;
  assert.equal(detectMeesho(s), 'me_br');
  const row = parseBr(s, 'p').records[0]!;
  assert.equal(row.revenue, 170);
  assert.equal(row.cancelledUnits, 2);
  assert.equal(row.netUnits, 0);
});

test('explicit Meesho sales amounts are already totals and a summary has no implied net units', () => {
  const s = readMeeshoWorkbook(
    Buffer.from('Date,SKU,Brand Category,Revenue,Units,Supplier Listed Price\n2026-11-02,P1,Care,170,2,100'),
    'summary.csv'
  )[0]!;
  assert.equal(detectMeesho(s), 'me_br');
  const row = parseBr(s, 'p').records[0]!;
  assert.equal(row.revenue, 170);
  assert.equal(row.category, 'Care');
  assert.equal(row.netUnits, undefined);
});
