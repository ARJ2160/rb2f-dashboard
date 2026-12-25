import { normKey } from '@dash/shared/blinkit';
import * as XLSX from 'xlsx';
import { reportHeader } from './imports';

export interface Sheet {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: unknown[][];
}

type Market = 'myntra' | 'nykaa' | 'firstcry' | 'meesho';

// Use the same key for the catalog, sales and ads. A merchant SKU and a
// marketplace SKU can both be present, in either column order.
const marketIds = {
  myntra: ['myntra sku code', 'myntra sku id'],
  nykaa: ['nykaa sku code', 'nykaa sku id', 'nykaa sku', 'nykaa product id'],
  firstcry: [
    'firstcry product id',
    'firstcry product code',
    'firstcry sku code',
    'firstcry sku id',
    'firstcry sku',
    'fc product id',
    'fc sku id',
    'fc sku code',
    'fc sku',
    'product id',
    'product code',
  ],
  meesho: [
    'meesho sku id',
    'meesho sku code',
    'meesho sku',
    'supplier sku id',
    'supplier sku code',
    'supplier sku',
  ],
};
const measures = new Set([
  'order id',
  'order line id',
  'order status',
  'order amount',
  'order value',
  'total order value',
  'sales',
  'revenue',
  'net revenue',
  'final amount',
  'gmv',
  'units',
  'quantity',
  'spend',
  'ad spend',
  'ad sales',
  'ad units',
  'impressions',
  'clicks',
  'volume',
  'searches',
  'sov',
  'share of voice',
  'share',
]);
const tokens = new Set([
  ...measures,
  'date',
  'order date',
  'state',
  'status',
  'style',
  'style id',
  'sku',
  'product',
  'title',
  'category',
  'selling price',
  'campaign',
  'campaign name',
  'campaign id',
  'placement',
  'term',
  'search term',
  'customer search term',
  'keyword',
  'match type',
  'target',
  'targeting',
  'targeted product',
  'target type',
  'target keyword',
  'rank',
]);

// A malformed sales or ad report must never trigger a full mapper replacement.
export function hasMapperColumns(s: Sheet, kind: 'sku' | 'style' | 'campaign') {
  if (!s.headers.includes('category') || s.headers.some((h) => measures.has(h))) return false;
  const hint = /\b(sku|style|campaign) mapper\b/.exec(normKey(s.fileName))?.[1];
  if (hint) return hint === kind;
  return !s.headers.includes('date') && !s.headers.includes('order date');
}

export function unknownReport(s: Sheet, market: string) {
  const file = normKey(s.fileName);
  const key = /\bcampaign mapper\b/.test(file)
    ? 'Campaign Name'
    : market === 'Myntra'
      ? 'Style ID'
      : market === 'FirstCry'
        ? 'SKU or Product ID'
        : market === 'Meesho'
          ? 'SKU or Supplier SKU ID'
          : 'SKU or Marketplace SKU Code';
  return `Sheet "${s.sheetName}" has no matching ${market} report columns. For a mapper, include ${key} and Category or Article Type in the same header row.`;
}

// Match spaces, punctuation, underscores and joined forms such as SkuCode.
// Within each group the first available label wins, regardless of column order.
function headerReader(market: Market) {
  const groups: Record<string, string[]> = {
    'style id': ['style id', 'myntra style id', 'style code', 'style number', 'style no'],
    // Myntra has both native and seller SKUs. Only the latter links sizes across exports.
    ...(market === 'myntra' ? { 'seller sku': ['seller sku code', 'seller sku', 'seller sku id'] } : {}),
    sku: [
      'marketplace sku code',
      'marketplace sku id',
      'marketplace sku',
      ...marketIds[market],
      'sku',
      'sku id',
      'sku code',
      'seller sku',
      'seller sku code',
      'seller sku id',
      'supplier sku',
      'supplier sku id',
      'supplier sku code',
      'product id',
      'product code',
      'manufacture sku code',
      'manufacturer sku code',
      'manufacturer sku',
      'vendor sku code',
      'vendor sku',
      'product sku code',
      'product sku',
      ...(market === 'meesho' ? ['catalog id', 'catalogue id'] : []),
    ],
    category: [
      'category',
      'category name',
      ...(market === 'meesho' ? ['brand category', 'brand catageory', 'brand catagory'] : []),
      'product category',
      'product category name',
      'sku category',
      'style category',
      'campaign category',
      'mapped category',
      'article type',
      'article type name',
      'sub category',
      'sub category name',
    ],
    title: [
      'title',
      'product title',
      'product name',
      'style name',
      'sku name',
      'sku title',
      'style title',
      'catalog name',
      'catalogue name',
    ],
    'selling price': ['selling price', 'sale price', 'sp', 'price'],
    'campaign name': ['campaign name', 'ad campaign name'],
  };
  const aliases = new Map<string, { name: string; rank: number }>();
  for (const [name, labels] of Object.entries(groups)) {
    labels.forEach((label, rank) => {
      const key = label.replaceAll(' ', '');
      if (!aliases.has(key)) aliases.set(key, { name, rank });
    });
  }
  for (const name of tokens) {
    const key = name.replaceAll(' ', '');
    if (!aliases.has(key)) aliases.set(key, { name, rank: 0 });
  }
  return (row: unknown[]) => {
    const headers: string[] = [];
    const chosen = new Map<string, { index: number; rank: number }>();
    for (const [index, value] of row.entries()) {
      const key = normKey(value)
        .replace(/ (inr|rs)$/, '')
        .replaceAll(' ', '');
      const match = aliases.get(key);
      if (!match) {
        headers.push(reportHeader(value));
        continue;
      }
      const { name, rank } = match;
      const prev = chosen.get(name);
      if (prev && prev.rank <= rank) {
        headers.push('');
        continue;
      }
      if (prev) headers[prev.index] = '';
      chosen.set(name, { index, rank });
      headers.push(name);
    }
    return headers;
  };
}

export function readMarketplaceWorkbook(market: Market, buf: Buffer, fileName: string): Sheet[] {
  const binary = (buf[0] === 0x50 && buf[1] === 0x4b) || (buf[0] === 0xd0 && buf[1] === 0xcf);
  const wb = XLSX.read(buf, {
    type: 'buffer',
    raw: !binary,
    cellDates: false,
    cellNF: false,
    cellStyles: false,
  });
  const readHeaders = headerReader(market);
  const out: Sheet[] = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws?.['!ref']) continue;
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    });
    let best = 1;
    let start = 0;
    let headers: string[] = [];
    for (const [i, row] of grid.slice(0, 100).entries()) {
      const candidate = readHeaders(row);
      const found = new Set(candidate.filter((h) => tokens.has(h)));
      // Prefer a complete key/category pair over a preamble of report metadata.
      const item =
        market === 'myntra'
          ? found.has('style id') || found.has('style')
          : found.has('sku') || (market === 'firstcry' && found.has('product'));
      const mapping = found.has('category') && (item || found.has('campaign') || found.has('campaign name'));
      const score = found.size + (mapping ? 1 : 0);
      if (score > best) {
        best = score;
        headers = candidate;
        start = i + 1;
      }
    }
    // Monthly exports can contain the header of each appended daily file.
    // The date may already be filled in even on those header lines.
    const header = grid[start - 1];
    const check = headers.flatMap((h, i) => (tokens.has(h) && h !== 'date' && h !== 'order date' ? [i] : []));
    const rows = header
      ? grid
          .slice(start)
          .filter(
            (r) =>
              r.some((c) => c != null && c !== '') &&
              !(check.length >= 2 && check.every((i) => r[i] === header[i]))
          )
      : [];
    out.push({ fileName, sheetName, headers, rows });
  }
  return out;
}
