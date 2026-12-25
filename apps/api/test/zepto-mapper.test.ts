import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectZepto, ingestZeptoFile, parseCampaignMapper, parseSkuMapper } from '#api/marketplaces/zepto/ingest';
import { readZeptoWorkbook, type Sheet } from '#api/marketplaces/zepto/sheet-reader';
import { resolveSkuNames } from '#api/marketplaces/zepto/sku-names';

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

const nameMapper = (csv: string, file = 'any-brand.csv') =>
  readZeptoWorkbook(Buffer.from(csv), file)[0]!;

test('name-only CSV reads independent SKU and product tables without treating short labels as IDs', () => {
  const s = nameMapper([
    'SKU Name,SKU,Category,SP,,,,ProductName,SKU,,,,SKU,category,,,,SKU,SKU Name',
    'Berry Jam 240g,Berry,Jam,270,,,,Honey Pack,Honey,,,,Combo,Gift Box,,,,Berry,Berry Pack',
    'Kids Honey 100g,Honey,Honey,,,,,Party Box,Combo',
    ',,,,,,,Berry Jam,Berry',
    'Berry Jam 240g,Berry,Jam',
    'Missing category,Other,',
  ].join('\n'));
  assert.equal(detectZepto(s), 'zp_sku_mapper');
  const p = parseSkuMapper(s, 'p');
  assert.deepEqual(p.records, []);
  const categories = new Map(p.names.map((r) => [r.nameKey, r.category]));
  assert.equal(categories.get('berry jam 240g'), 'Jam');
  assert.equal(categories.get('honey pack'), 'Honey');
  assert.equal(categories.get('party box'), 'Gift Box');
  assert.equal(categories.get('berry pack'), 'Jam');
  assert.equal(categories.get('berry jam'), 'Jam');
  assert.ok(!categories.has('missing category'));
  assert.match(p.warnings.join(' '), /without a category/i);
});

test('name mappers work without brand or file name hints, with a preamble and reordered headers', () => {
  for (const header of ['SKU Name', 'SKU', 'Product Name', 'ProductName', 'SKU_Name', 'SKUName']) {
    const s = nameMapper('My catalogue\n\nCategory,' + header + '\nJam,  Berry  240g  \nJam,BERRY 240G');
    assert.equal(detectZepto(s), 'zp_sku_mapper', header);
    assert.deepEqual(parseSkuMapper(s, 'another').names, [
      { profileId: 'another', nameKey: 'berry 240g', category: 'Jam' },
    ]);
  }
});

test('conflicting names and ambiguous short labels never pick a category by row order', () => {
  const s = nameMapper([
    'SKU Name,SKU,Category,,ProductName,SKU',
    'One,ABC,Fruit,,Ambiguous,ABC',
    'Two,ABC,Snack,,One,ABC',
    'Clash,X,Fruit',
    'CLASH,X,Snack',
  ].join('\n'));
  const p = parseSkuMapper(s, 'p');
  assert.deepEqual(p.names.map((r) => [r.nameKey, r.category]), [['one', 'Fruit'], ['two', 'Snack']]);
  assert.match(p.warnings.join(' '), /conflict/i);
});

test('a mapper with UUIDs under SKU still uses the real ID', () => {
  const s = nameMapper('SKU,SKU Name,Category\n' + U1 + ',Bites,Snack');
  assert.equal(detectZepto(s), 'zp_sku_mapper');
  assert.deepEqual(parseSkuMapper(s, 'p').records, [{ profileId: 'p', skuId: U1, skuName: 'Bites', category: 'Snack' }]);
});

test('mapper columns do not divert exports with metrics, campaign or product identifiers', () => {
  for (const extra of ['Spend', 'Units', 'Sales Date', 'GMV', 'Quantity', 'Impressions', 'Revenue', 'Clicks']) {
    const s = nameMapper('SKU Name,SKU,Category,' + extra + '\nA,a,C,1');
    assert.equal(detectZepto(s), 'unknown', extra);
  }
  assert.equal(detectZepto(nameMapper('ProductID,ProductName,Category\n1,A,C')), 'zp_product');
  assert.equal(detectZepto(nameMapper('Campaign Name,SKU Name,Category\nX,A,C')), 'zp_campaign_mapper');
});

test('unusable SKU mapper CSV explains required columns without mentioning a fictitious sheet', async () => {
  const [result] = await ingestZeptoFile('p', 'sku_mapper/unknown.csv', Buffer.from('Title,Price\nA,12'));
  assert.equal(result?.status, 'skipped');
  assert.match(result?.message ?? '', /SKU Name/i);
  assert.match(result?.message ?? '', /Category/i);
  assert.doesNotMatch(result?.message ?? '', /Sheet1/);
});

test('a two-column Campaign mapper is recognised through the CSV reader', () => {
  const sheet = nameMapper('Campaign,Category\nA,Tea');
  assert.equal(detectZepto(sheet), 'zp_campaign_mapper');
  assert.equal(parseCampaignMapper(sheet, 'p').records[0]?.category, 'Tea');
});

test('SKU Category and Product Category are valid mapper headings, while metrics still identify reports', () => {
  for (const column of ['SKU Category', 'Product Category']) {
    const s = nameMapper('SKU Name,' + column + '\nHerbal,Tea');
    assert.equal(detectZepto(s), 'zp_sku_mapper');
    assert.equal(parseSkuMapper(s, 'p').names[0]?.category, 'Tea');
  }
  assert.equal(detectZepto(nameMapper('PVID,ProductID,ProductName,Spend,Impressions\nX,X,R,32,23')), 'zp_product');
  assert.equal(detectZepto(nameMapper('SKU Name,SKU Category,Units\nTea,Foods,4')), 'unknown');
});

test('a UTF-8 CSV without a BOM matches report names and keeps distinct pack sizes', () => {
  const s = nameMapper('SKU Name,Category\nCaf\u00e9 50g,Tea\n\u0936\u0939\u0926,Honey\nSKU Name,Category');
  const { names } = parseSkuMapper(s, 'p');
  assert.equal(names.length, 2);
  const resolved = resolveSkuNames('p', names, [
    { skuId: U1, skuName: 'CAF\u00c9   50g' },
    { skuId: U2, skuName: 'Caf\u00e9 500g' },
    { skuId: U3, skuName: '\u0936\u0939\u0926' },
  ]);
  assert.deepEqual(resolved.map((r) => [r.skuId, r.category]), [[U1, 'Tea'], [U3, 'Honey']]);
});

test('one category per actual ID across sales, ad and inventory names, with conflicting IDs left unmapped', () => {
  const s = nameMapper('SKU Name,SKU,Category,,ProductName,SKU\nBerry 240g,B1,Jam,,Berry Pack,B1\nClover,H1,Honey');
  const { names } = parseSkuMapper(s, 'p');
  const resolved = resolveSkuNames('p', names, [
    { skuId: U1, skuName: 'Berry Pack' },
    { skuId: U1, skuName: 'Berry 240g' },
    { skuId: U2, skuName: 'Clover' },
    { skuId: U2, skuName: 'Berry 240g' },
    { skuId: U2, skuName: 'Clover' },
    { skuId: U3, skuName: 'Unknown' },
  ]);
  assert.deepEqual(resolved.map((r) => [r.profileId, r.skuId, r.category, r.byName]), [['p', U1, 'Jam', true]]);
});

test('a listed product title can omit the Zepto pack suffix only if its variants agree', () => {
  const s = nameMapper([
    'SKU Name,SKU,Category,,ProductName,SKU',
    'Oat Bites 100.0 GRAM,Small,Snacks,,Oat Bites,Other label',
    'Oat Bites 200.0 GRAM,Large,Snacks,,Tea,Unknown',
    'Tea 250.0 GRAM,T1,Tea,,Juice 500.0 MILLILITRE,Unknown',
    'Tea 500.0 GRAM,T2,Gift Sets',
    'Juice 250.0 MILLILITRE,J,Drink',
    'Unlisted 100.0 GRAM,U,Snacks',
  ].join('\n'));
  const names = new Map(parseSkuMapper(s, 'p').names.map((r) => [r.nameKey, r.category]));
  assert.equal(names.get('oat bites'), 'Snacks');
  assert.equal(names.get('tea 500 0 gram'), 'Gift Sets');
  assert.ok(!names.has('tea'));
  assert.ok(!names.has('juice 500 0 millilitre'));
  assert.ok(!names.has('unlisted'));
});
