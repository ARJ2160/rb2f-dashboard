import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectZepto, parseCampaignMapper } from '../src/zepto/ingest';
import type { Sheet } from '../src/zepto/sheet-reader';

// Client layout: A-B is CampaignName → SKU Name, E-F is the real Campaign → Category table.
const clientMapper: Sheet = {
  fileName: 'awenest_campaign_mapper_20261201_20261213.csv',
  sheetName: 'Sheet1',
  headers: ['campaignname', 'sku name', '', '', 'campaign', 'category', 'targeting', 'product 1', '', 'campaign', 'category'],
  rows: [
    ['RB/Branded', 'Branded', 'SKU', null, 'toothbrush', 'Toothbrush 3P', 'Generic', 'Bamboo Toothbrush', null, 'Air Purifier - Generic', null],
    ['RB/Loofah', 'Loofah', 'Air Purifier', null, 'RB/Stain Remover', 'Stain Remover', 'Generic', 'Stain Remover, 75ml', null, 'All Branded', null],
    [null, null, null, null, 'RB/Branded', 'Branded', 'Generic', 'Branded', null, null, null],
  ],
};

test('a campaign mapper headed "Campaign" / "Category" is recognised', () => {
  assert.equal(detectZepto(clientMapper), 'zp_campaign_mapper');
});

test('the mapper reads the campaign column paired with Category, not the CampaignName → SKU Name list', () => {
  const p = parseCampaignMapper(clientMapper, 'p');
  assert.deepEqual(
    p.records.map((r) => [r.campaignName, r.category]),
    [
      ['toothbrush', 'Toothbrush 3P'],
      ['RB/Stain Remover', 'Stain Remover'],
      ['RB/Branded', 'Branded'],
    ]
  );
});

test('the classic "Campaign Name" + "Category" layout still works', () => {
  const s: Sheet = { fileName: 'm.csv', sheetName: 's', headers: ['campaign name', 'category'], rows: [['A', 'Cat A']] };
  assert.equal(detectZepto(s), 'zp_campaign_mapper');
  assert.deepEqual(parseCampaignMapper(s, 'p').records.map((r) => [r.campaignName, r.category]), [['A', 'Cat A']]);
});

test('an ad report with a Category column is not mistaken for a mapper', () => {
  const s: Sheet = { fileName: 'p.csv', sheetName: 's', headers: ['productid', 'productname', 'campaign name', 'category', 'spend'], rows: [] };
  assert.notEqual(detectZepto(s), 'zp_campaign_mapper');
});

import { parseSkuMapper } from '../src/zepto/ingest';

// Client layout: A–C full name / short name → Category; F–H SKU Code (UUID) → full name → short name; L–M short name → Category.
const U1 = '7302b7cb-c398-4e25-aa22-757d365c0c3b';
const U2 = '0838ee98-dba2-44cb-8efa-4f40812853e6';
const U3 = '22bbac20-3b28-4904-87b5-cc6a3e0fd009';
const clientSkuMapper: Sheet = {
  fileName: 'awenest_sku_mapper_20261101_20261107.csv',
  sheetName: 'Sheet1',
  headers: ['sku', 'sku name', 'category', 'bottle dishwash', '', 'sku code', 'sku name', 'sku', '', '', '', 'sku name', 'category'],
  rows: [
    ['Awenest Magic Eraser 1.0 PIECE', 'Magic Eraser 1P', 'Magic Eraser 1P', null, null, U1, 'Awenest Magic Eraser 1.0 PIECE', 'Magic Eraser 1P', null, null, null, 'Stain Remover, 75ml', 'Stain Remover'],
    ['x', 'y', 'z', null, null, U2, 'Awenest Bye-Bye Instant Stain Remover Fabic Spray 75.0 MILLILITRE', 'Stain Remover, 75ml', null, null, null, null, null],
    [null, null, null, null, null, U3, 'Awenest Bamboo Cotton Buds 100.0 PIECE', 'Not In Any Table', null, null, null, null, null],
  ],
};

test('a client SKU mapper (SKU Code + Category tables side by side) is recognised', () => {
  assert.equal(detectZepto(clientSkuMapper), 'zp_sku_mapper');
});

test('SKU Code rows get their category through the name tables', () => {
  const p = parseSkuMapper(clientSkuMapper, 'p');
  assert.deepEqual(
    p.records.map((r) => [r.skuId, r.skuName, r.category]),
    [
      [U1, 'Awenest Magic Eraser 1.0 PIECE', 'Magic Eraser 1P'],
      [U2, 'Awenest Bye-Bye Instant Stain Remover Fabic Spray 75.0 MILLILITRE', 'Stain Remover'],
      [U3, 'Awenest Bamboo Cotton Buds 100.0 PIECE', ''],
    ]
  );
  assert.match(p.warnings.join(' '), /1 SKU\(s\) in the mapper have no category/);
});

test('the classic PVID SKU ID mapper still works', () => {
  const s: Sheet = { fileName: 'm.csv', sheetName: 's', headers: ['pvid sku id', 'sku name', 'category'], rows: [[U1, 'Eraser', 'Cleaning']] };
  assert.equal(detectZepto(s), 'zp_sku_mapper');
  assert.deepEqual(parseSkuMapper(s, 'p').records.map((r) => [r.skuId, r.category]), [[U1, 'Cleaning']]);
});

test('a sales export is never taken for a SKU mapper', () => {
  const s: Sheet = { fileName: 's.csv', sheetName: 's', headers: ['sales date', 'sku id', 'sku name', 'category', 'gmv'], rows: [] };
  assert.equal(detectZepto(s), 'zp_sales');
});
