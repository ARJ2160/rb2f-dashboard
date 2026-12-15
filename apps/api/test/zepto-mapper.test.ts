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
