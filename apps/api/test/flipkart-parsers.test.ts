import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';

import { detectFlipkart, parseFsnMapper, parseTraffic } from '#api/marketplaces/flipkart/ingest';
import { readFlipkartWorkbook } from '#api/marketplaces/flipkart/sheet-reader';

function readSheet(rows: (string | number)[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  const [sheet] = readFlipkartWorkbook(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'report.xlsx');
  assert.ok(sheet);
  return sheet;
}

test('Flipkart mapper reads the serial number, product title, category and SP from Sheet1', () => {
  const sheet = readSheet([
    ['Seller SKU Id', 'Flipkart Serial Number', 'Listing ID', 'Product Title', 'Sub-Category', 'Category', 'MRP', 'SP'],
    ['SKU-1', 'ABC1234567890XYZ', 'LSTABC1234567890XYZ456DEF', 'Sports top', 'Tops', 'Sports', 999, 500],
  ]);
  assert.equal(detectFlipkart(sheet), 'fk_fsn_mapper');
  assert.deepEqual(parseFsnMapper(sheet, 'p').records, [
    { profileId: 'p', fsn: 'ABC1234567890XYZ', title: 'Sports top', category: 'Sports', sellingPrice: 500 },
  ]);
});

test('Flipkart traffic uses the full impression date and extracts the mapper FSN from the listing ID', () => {
  const sheet = readSheet([
    ['Date', 'Listing Id', 'SKU Id', 'Product Title', 'Category', 'Impression Date', 'Revenue', 'Product Views', 'Product Clicks', 'Sales'],
    [1, 'LSTABC1234567890XYZ456DEF', 'SKU-1', 'Sports top', 'Clothing', 46327, 1000, 120, 8, 2],
    [1, 'LSTBAD', 'SKU-2', 'Other', 'Clothing', 46327, 500, 12, 1, 1],
  ]);
  assert.equal(detectFlipkart(sheet), 'fk_traffic');
  const { records, dates, warnings } = parseTraffic(sheet, 'p');
  assert.deepEqual(dates, ['2026-11-01']);
  assert.deepEqual(records, [
    {
      profileId: 'p', date: '2026-11-01', fsn: 'ABC1234567890XYZ', title: 'Sports top',
      revenueGross: 1000, units: 2, impressionsTotal: 120, clicksTotal: 8,
    },
  ]);
  assert.match(warnings.join(' '), /1 traffic row/);
});

test('Flipkart traffic prefers an explicit FSN and retains the original metric names', () => {
  const sheet = readSheet([
    ['Date', 'FSN', 'Listing ID', 'Title', 'GMV', 'Units', 'Impressions', 'Clicks'],
    ['2026-11-02', 'F1', 'LSTABC1234567890XYZ456DEF', 'Top', 50, 1, 30, 3],
  ]);
  assert.equal(detectFlipkart(sheet), 'fk_traffic');
  assert.deepEqual(parseTraffic(sheet, 'p').records, [
    {
      profileId: 'p', date: '2026-11-02', fsn: 'F1', title: 'Top',
      revenueGross: 50, units: 1, impressionsTotal: 30, clicksTotal: 3,
    },
  ]);
});

test('Flipkart campaign ads with listing IDs are still campaign reports', () => {
  const sheet = readSheet([
    ['Campaign Name', 'Listing Id', 'Impressions', 'Clicks', 'Spend'],
    ['Launch', 'LSTABC1234567890XYZ456DEF', 30, 3, 20],
  ]);
  assert.equal(detectFlipkart(sheet), 'fk_ad_campaign');
});

test('a partial traffic export cannot replace the FSN mapper just because it has a category', () => {
  const sheet = readSheet([
    ['FSN', 'Category', 'Impression Date', 'Product Views', 'Revenue'],
    ['F1', 'Clothing', 46327, 120, 1000],
  ]);
  assert.equal(detectFlipkart(sheet), 'unknown');
});
