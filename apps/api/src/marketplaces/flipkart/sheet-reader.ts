import { normKey } from '@dash/shared/blinkit';
import { reportHeader } from '#api/marketplaces/retail/imports';
import * as XLSX from 'xlsx';

/**
 * Pure Flipkart workbook reader — buffer in, sheets out, no DB / env import.
 * The header row is found by content in the first 25 rows (Flipkart exports can
 * carry a title / metadata preamble above the header).
 */

export interface Sheet {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: unknown[][];
}

// In Earn More, Product Id is the FSN. Keep it distinct from the seller SKU.
const flipkartHeader = (value: unknown) =>
  normKey(value) === 'product id' ? 'product id' : reportHeader(value);

// Use the same normalised aliases for header scoring, detection and parsing.
export const FK_HEADERS = {
  fsn: ['fsn', 'flipkart serial number'],
  title: ['title', 'product title', 'product'],
  sellingPrice: ['selling price', 'sp'],
  // In listing-level traffic, Date is only the day of the month.
  trafficDate: ['impression date', 'date'],
  trafficUnits: ['units', 'quantity', 'sales'],
  trafficViews: ['impressions', 'views', 'product views'],
  trafficClicks: ['clicks', 'product clicks'],
};

const TOKENS = new Set(['order date', 'sales', 'term',
  ...Object.values(FK_HEADERS).flat(),
  // traffic / total sales
  'listing id',
  'revenue',
  'gmv',
  // earn more
  'product id',
  'cancellation units',
  'final sale units',
  'final sale amount',
  'returns',
  'return units',
  'cancellations',
  'cancelled units',
  'net revenue',
  'net units',
  // ads
  'campaign',
  'campaign name',
  'campaign id',
  'spend',
  'ad spend',
  'ad sales',
  'ad units',
  'placement',
  'search term',
  'customer search term',
  'keyword',
  'match type',
  // mappers
  'category',
  'sku',
  'city',
]);

function isBinary(buf: Buffer) {
  if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) return true;
  return buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
}

/** Workbook / CSV → sheets with the header row located by content. */
export function readFlipkartWorkbook(buf: Buffer, fileName: string): Sheet[] {
  const binary = isBinary(buf);
  const wb = XLSX.read(buf, { type: 'buffer', raw: !binary, cellDates: false, cellNF: false, cellStyles: false });
  const out: Sheet[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws || !ws['!ref']) continue;
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    let h = -1,
      best = 0;
    for (let i = 0; i < Math.min(grid.length, 25); i++) {
      const score = (grid[i] ?? []).filter((c) => c != null && TOKENS.has(flipkartHeader(c))).length;
      if (score > best) {
        best = score;
        h = i;
      }
    }
    if (best < 2) {
      out.push({ fileName, sheetName: name, headers: [], rows: [] });
      continue;
    }
    out.push({
      fileName,
      sheetName: name,
      headers: (grid[h] ?? []).map(flipkartHeader),
      rows: grid.slice(h + 1).filter((r) => r.some((c) => c != null && c !== '')),
    });
  }
  return out;
}
