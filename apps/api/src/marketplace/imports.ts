import { isIsoDate } from '@dash/shared';
import { normKey } from '@dash/shared/blinkit';
import { fileDateRange } from '../blinkit/ingestion/clean';

// Use the same aliases while scoring the header and reading its values.
const aliases = new Map(
  Object.entries({
    asin: 'fsn',
    'total sales': 'revenue',
    'total revenue': 'revenue',
    'sales value': 'revenue',
    'gross sales': 'revenue',
    'gross revenue': 'revenue',
    'total units': 'units',
    'units sold': 'units',
    qty: 'quantity',
    'seller sku': 'sku',
    'seller sku id': 'sku',
    'sku id': 'sku',
    'sku code': 'sku',
    'supplier sku': 'sku',
    'supplier sku id': 'sku',
    'product id': 'sku',
    'style code': 'style id',
    'product name': 'title',
    'shipping state': 'state',
    'customer state': 'state',
    'delivery state': 'state',
    'sale date': 'date',
    'sales date': 'date',
    'sub order id': 'order id',
    'overall impressions': 'impressions',
    'overall clicks': 'clicks',
    'total impressions': 'impressions',
    'total clicks': 'clicks',
    'ad impressions': 'impressions',
    'ad clicks': 'clicks',
    'total spend': 'spend',
    spends: 'spend',
    'ad spends': 'spend',
    cost: 'spend',
    'ad revenue': 'ad sales',
    'attributed sales': 'ad sales',
    'attributed units': 'ad units',
    'placement name': 'placement',
    'placement type': 'placement',
    'search query': 'search term',
    'keyword targeting search term': 'search term',
    'search volume': 'volume',
    'searches volume': 'volume',
    'product targeting': 'targeted product',
    'target product': 'targeted product',
    'targeted style id': 'targeted product',
    'sku sov': 'sov',
    'returned units': 'return units',
    'canceled units': 'cancelled units',
    'net sales': 'net revenue',
  })
);

export function reportHeader(value: unknown): string {
  const name = normKey(value).replace(/ (inr|rs)$/, '');
  return aliases.get(name) ?? name;
}

export function exportPeriod(file: string, opts: { from?: string; to?: string }): [string, string] {
  const [from, to] = fileDateRange(file) ?? [opts.from, opts.to];
  if (!from || !to || !isIsoDate(from) || !isIsoDate(to) || from > to) {
    throw new Error('Set the report dates on upload or include YYYYMMDD_YYYYMMDD in the filename.');
  }
  return [from, to];
}

type AdValues = { impressions?: number; clicks?: number; spend?: number; adSales?: number; adUnits?: number };

// A campaign can have multiple rows at a finer grain than the report table.
// Fold all rows at the storage key before replacing this export window.
export function accumulateAd<T extends AdValues>(by: Map<string, T>, key: string, row: T) {
  const prior = by.get(key);
  if (!prior) {
    by.set(key, row);
    return;
  }
  for (const k of ['impressions', 'clicks', 'spend', 'adSales', 'adUnits'] as const)
    prior[k] = (prior[k] ?? 0) + (row[k] ?? 0);
}
