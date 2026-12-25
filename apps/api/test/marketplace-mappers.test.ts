import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';

import { detectFirstcry, parseSkuMapper as firstcryMapper } from '#api/marketplaces/firstcry/ingest';
import { readFirstcryWorkbook } from '#api/marketplaces/firstcry/sheet-reader';
import { detectMeesho, ingestMeeshoFile, parseSkuMapper as meeshoMapper } from '#api/marketplaces/meesho/ingest';
import { readMeeshoWorkbook } from '#api/marketplaces/meesho/sheet-reader';
import { detectMyntra, parseStyleMapper, parseTotalSales } from '#api/marketplaces/myntra/ingest';
import { readMyntraWorkbook } from '#api/marketplaces/myntra/sheet-reader';
import { detectNykaa, parseSkuMapper as nykaaMapper, parseSales } from '#api/marketplaces/nykaa/ingest';
import { readNykaaWorkbook } from '#api/marketplaces/nykaa/sheet-reader';
import { dimensionLoader } from '#api/marketplaces/retail/dimensions';
import { parseCampaignMapper, styleSkuAliases } from '#api/marketplaces/retail/mappers';

function workbook(rows: unknown[][], sheet = 'Sheet1'): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), sheet);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('Myntra Sheet1 style export uses Style ID, Style Name and Article Type across sizes', () => {
  const headers = [
    'style id',
    'seller sku code',
    'style name',
    'style status description',
    'article type',
    'size',
    'mrp',
    'listing status',
    'listing status description',
    'seller listing comments',
    'onhold reason',
    'ARTICLE',
  ];
  const file = workbook([
    headers,
    [123, 'SM', 'Crew Tee', 'Active', 'Tops', 'S', 999, 'Live', '', '', '', 'T1'],
    [123, 'MD', 'Crew Tee', 'Active', 'Tops', 'M', 999, 'Live', '', '', '', 'T1'],
    headers,
    [456, 'LG', '', 'Active', null, 'L'],
    [456, 'XL', 'Blue jeans', 'Active', 'Denim', 'XL'],
  ]);
  const s = readMyntraWorkbook(file, 'style_mapper/brand_style_mapper_20261101_20261210.xlsx')[0]!;
  assert.equal(detectMyntra(s), 'my_style_mapper');
  assert.deepEqual(parseStyleMapper(s, 'p'), {
    records: [
      { profileId: 'p', styleId: '123', title: 'Crew Tee', category: 'Tops', sellingPrice: 0 },
      { profileId: 'p', styleId: '456', title: 'Blue jeans', category: 'Denim', sellingPrice: 0 },
    ],
    warnings: [],
  });
});

test('Nykaa Sheet1 SKU export uses marketplace codes and retains missing categories', () => {
  const headers = [
    'MarketPlace SkuCode',
    'Manufacture Sku Code',
    'Sku Name',
    'MRP',
    'Selling Price',
    'Seller Inv',
    'Seller Name',
    'Sku Size',
    'Sku Color',
    'Article',
    'Category',
  ];
  const file = workbook([
    headers,
    ['0012', 'A', 'Tee', 999, 599, 1, 'Shop', 'M', 'Blue', 'T1', 'Tops'],
    ['0013', 'B', 'Tee', 999, 599, 1, 'Shop', 'L', 'Blue', 'T1', null],
  ]);
  const s = readNykaaWorkbook(file, 'brand.xlsx')[0]!;
  assert.equal(detectNykaa(s), 'nk_sku_mapper');
  const parsed = nykaaMapper(s, 'p');
  assert.deepEqual(parsed.records[0], {
    profileId: 'p',
    sku: '0012',
    title: 'Tee',
    sellingPrice: 599,
    category: 'Tops',
  });
  assert.equal(parsed.records[1]?.category, 'UNMAPPED');
  assert.match(parsed.warnings.join(' '), /1 of 2/);
  const sales = readNykaaWorkbook(
    Buffer.from(
      'Date,Seller SKU ID,Manufacture Sku Code,MarketPlaceSkuCode,Revenue,Units\n2026-11-01,S,A,0012,599,1'
    ),
    'sales.csv'
  )[0]!;
  assert.equal(detectNykaa(sales), 'nk_sales_report');
  assert.equal(parseSales(sales, 'p', 'seller').records[0]?.sku, parsed.records[0]?.sku);
});

test('FirstCry product codes remain independent of column order, title rows and tab names', () => {
  const file = workbook(
    [
      ...Array.from({ length: 27 }, () => ['Catalog']),
      [
        'Seller SKU',
        'FirstCry ProductID',
        'Product Title',
        'Article Type',
        'Category Name',
        'SellingPrice (Rs.)',
      ],
      ['seller-1', '0088', 'Bottle', 'Infant', 'Feeding', 249],
    ],
    'Catalog 2026'
  );
  const s = readFirstcryWorkbook(file, 'sku_mapper/brand.xlsx')[0]!;
  assert.equal(detectFirstcry(s), 'fc_sku_mapper');
  assert.deepEqual(firstcryMapper(s, 'p').records, [
    { profileId: 'p', sku: '0088', title: 'Bottle', category: 'Feeding', sellingPrice: 249 },
  ]);
});

test('Meesho supplier SKUs take precedence over catalog IDs and totals are ignored', () => {
  const file = workbook([
    ['Catalog ID', 'Supplier_SKU_ID', 'ProductName', 'Sub-Category', 'SP'],
    [89, '0004', 'Dress', 'Kids', 400],
    [90, 'Grand Total'],
  ]);
  const s = readMeeshoWorkbook(file, 'sku_mapper/brand.xlsx')[0]!;
  assert.equal(detectMeesho(s), 'me_sku_mapper');
  assert.deepEqual(meeshoMapper(s, 'p').records, [
    { profileId: 'p', sku: '0004', title: 'Dress', category: 'Kids', sellingPrice: 400 },
  ]);
});

test('campaign mappers use CampaignName even if an item identifier is also supplied', () => {
  const file = workbook([
    ['CampaignName', 'SKU', 'Style ID', 'Mapped Category'],
    ['Launch', '0001', 123, 'Shoes'],
  ]);
  const name = 'campaign_mapper/brand.xlsx';
  for (const [read, detect, expected] of [
    [readMyntraWorkbook, detectMyntra, 'my_campaign_mapper'],
    [readNykaaWorkbook, detectNykaa, 'nk_campaign_mapper'],
    [readFirstcryWorkbook, detectFirstcry, 'fc_campaign_mapper'],
  ] as const) {
    const s = read(file, name)[0]!;
    assert.equal(detect(s), expected);
    assert.deepEqual(parseCampaignMapper(s, 'p').records, [
      { profileId: 'p', campaignName: 'Launch', category: 'Shoes' },
    ]);
  }
});

test('order line exports with Article Type are sales, excluding repeated headers even with dates filled in', () => {
  const h = [
    'date',
    'order line id',
    'style id',
    'seller sku code',
    'style name',
    'article type',
    'order status',
    'final amount',
    'state',
  ];
  const file = workbook([
    h,
    [46327, 123, 77, 'A', 'Crew Tee', 'Tops', 'SH', 550, 'Goa'],
    [46327, ...h.slice(1)],
    [46327, 456, 77, 'B', 'Crew Tee', 'Tops', 'C', 450, 'Goa'],
  ]);
  const s = readMyntraWorkbook(file, 'total_sales/brand.xlsx')[0]!;
  assert.equal(detectMyntra(s), 'my_total_sales');
  const p = parseTotalSales(s, 'p');
  assert.deepEqual(
    p.records.map((r) => [r.styleId, r.date, r.sellerSku, r.articleType, r.revenue, r.units]),
    [
      ['77', '2026-11-01', 'A', 'Tops', 550, 1],
      ['77', '2026-11-01', 'B', 'Tops', 450, 1],
    ]
  );
  assert.match(p.warnings.join(' '), /one unit/);
  const withQty = readMyntraWorkbook(
    workbook([
      [...h, 'Qty'],
      [46327, 123, 77, 'A', 'Crew Tee', 'Tops', 'SH', 550, 'Goa', 3],
    ]),
    'sales.xlsx'
  )[0]!;
  assert.equal(parseTotalSales(withQty, 'p').records[0]?.units, 3);
});

test('partial reports and empty or invalid mapper exports cannot replace good mappings', async () => {
  const partial = workbook([
    ['Date', 'SKU', 'StyleID', 'Category', 'Total Sales'],
    [46327, '1', 12, 'Tops', 600],
  ]);
  for (const [read, detect] of [
    [readNykaaWorkbook, detectNykaa],
    [readMeeshoWorkbook, detectMeesho],
    [readFirstcryWorkbook, detectFirstcry],
    [readMyntraWorkbook, detectMyntra],
  ] as const) {
    assert.equal(detect(read(partial, 'sales.xlsx')[0]!), 'unknown');
  }
  const bad = await ingestMeeshoFile(
    'p',
    'sku_mapper/brand.xlsx',
    workbook([
      ['Something', 'Category'],
      ['X', 'Shoes'],
    ])
  );
  assert.equal(bad[0]?.status, 'skipped');
  assert.match(bad[0]?.message ?? '', /Supplier SKU ID.*Category/);
  const empty = await ingestMeeshoFile(
    'p',
    'sku_mapper/brand.xlsx',
    workbook([
      ['SKU', 'Category'],
      ['X', '#N/A'],
      [null, 'Shoes'],
    ])
  );
  assert.equal(empty[0]?.status, 'skipped');
  assert.match(empty[0]?.warnings?.join(' ') ?? '', /Existing mappings kept/);
});

test('a two-column mapper wins over a metadata row with two recognised labels', () => {
  const file = workbook([
    ['Date', 'Status'],
    ['FC_SKU_CODE', 'Category'],
    ['0007', 'Toys'],
  ]);
  const s = readFirstcryWorkbook(file, 'mapper.xlsx')[0]!;
  assert.equal(detectFirstcry(s), 'fc_sku_mapper');
  assert.equal(firstcryMapper(s, 'p').records[0]?.sku, '0007');
});

test('only unambiguous seller SKUs resolve Myntra variants, independently of the native SKU', () => {
  const s = readMyntraWorkbook(
    workbook([
      ['Myntra SKU Code', 'Seller SKU Code', 'Style ID', 'Category'],
      ['11', 'A', '111', 'Kids'],
      ['12', 'B', '112', 'Kids'],
      ['13', 'B', '113', 'Kids'],
      ['14', 'B', '112', 'Kids'],
    ]),
    'catalog.xlsx'
  )[0]!;
  assert.deepEqual(styleSkuAliases(s, 'p'), [{ profileId: 'p', sellerSku: 'A', styleId: '111' }]);
});

test('dashboard requests share concurrent dimension reads and see later syncs from other processes', async () => {
  let latest = 'Old';
  const { get, invalidate } = dimensionLoader(async () => latest);
  const old = get('p');
  assert.equal(get('p'), old);
  assert.equal(await old, 'Old');
  latest = 'New';
  assert.equal(await get('p'), 'New');
  const underway = get('p');
  invalidate('p');
  const afterSync = get('p');
  assert.notEqual(underway, afterSync);
  await Promise.all([underway, afterSync]);
});
