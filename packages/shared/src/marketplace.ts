import { pct, ratio, type AdMetrics } from './metrics';
import type { SummaryRow } from './api-types';

export const retailMarkets = ['flipkart', 'myntra', 'nykaa', 'meesho', 'firstcry'] as const satisfies readonly import('./marketplaces').Marketplace[];
export type RetailMarket = (typeof retailMarkets)[number];
export type RetailView = 'summary' | 'dsr' | 'dur' | 'category' | 'placements' | 'search';
export const retailReports = {
  flipkart: {
    item: 'FSN',
    sales: 'Traffic and Earn More',
    placements: 'Placement Performance',
    search: 'Search Term',
  },
  myntra: {
    item: 'Style ID',
    sales: 'Total Sales',
    placements: 'Placement',
    search: 'Keyword Targeting Search Term',
  },
  nykaa: { item: 'SKU', sales: 'Fashion MIS and Seller Portal Sales', placements: 'Placement', search: null },
  meesho: { item: 'SKU', sales: 'Business and Orders reports', placements: null, search: null },
  firstcry: { item: 'SKU', sales: 'Sales Report', placements: null, search: 'Performance Keyword' },
} as const;
export function isRetailMarket(m: string | null): m is RetailMarket {
  return retailMarkets.some((id) => id === m);
}

export interface RetailPeriod {
  from: string;
  to: string;
}
export interface RetailCoverage {
  sales: RetailPeriod | null;
  hasGross: boolean;
  periods: RetailPeriod[];
  categories: string[];
  latest: string | null;
  summaries: RetailPeriod[];
}

export type RetailBase = Partial<
  Record<
    | 'sales'
    | 'units'
    | 'netSales'
    | 'netUnits'
    | 'returned'
    | 'cancelled'
    | 'rto'
    | 'trafficImpr'
    | 'trafficClicks'
    | 'impressions'
    | 'clicks'
    | 'spend'
    | 'adSales'
    | 'adUnits',
    number
  >
>;
export function retailMetrics(b: RetailBase) {
  return {
    ...b,
    asp: ratio(b.sales, b.units),
    trafficCtr: pct(b.trafficClicks, b.trafficImpr),
    ctrPct: pct(b.clicks, b.impressions),
    crPct: pct(b.adUnits, b.clicks),
    cpc: ratio(b.spend, b.clicks),
    acosPct: pct(b.spend, b.adSales),
    tacosPct: pct(b.spend, b.sales),
    roas: ratio(b.adSales, b.spend),
  };
}
export type RetailMetrics = ReturnType<typeof retailMetrics>;
export type RetailColumn = Pick<SummaryRow, 'label' | 'format' | 'better'> & { key: keyof RetailMetrics };
export function retailColumns(m: RetailMarket, ads: boolean): RetailColumn[] {
  const net = m === 'flipkart' || m === 'meesho';
  const cols: RetailColumn[] = [];
  function add(
    key: keyof RetailMetrics,
    label: string,
    format: RetailColumn['format'] = 'int',
    better: RetailColumn['better'] = 'up'
  ) {
    cols.push({ key, label, format, better });
  }
  add('sales', net ? 'Gross sales' : 'Total sales', 'money');
  add('units', net ? 'Gross units' : 'Units');
  add('asp', 'Avg. selling price', 'money');
  if (net) {
    add('netSales', 'Net sales', 'money');
    add('netUnits', 'Net units');
    add('returned', 'Returns', 'int', 'down');
    add('cancelled', 'Cancellations', 'int', 'down');
    if (m === 'meesho') add('rto', 'RTO units', 'int', 'down');
  }
  if (m === 'flipkart') {
    add('trafficImpr', 'Total impressions');
    add('trafficClicks', 'Total clicks');
    add('trafficCtr', 'Overall CTR', 'pct');
  }
  if (ads) {
    add('spend', 'Ad spend', 'money', 'none');
    add('adSales', 'Ad sales', 'money');
    add('adUnits', 'Ad units');
    add('impressions', 'Ad impressions');
    add('clicks', 'Ad clicks');
    add('ctrPct', 'Ad CTR', 'pct');
    add('cpc', 'CPC', 'money', 'down');
    add('crPct', 'Ad conversion', 'pct');
    add('acosPct', 'ACoS', 'pct', 'down');
    add('tacosPct', 'TACoS', 'pct', 'down');
    add('roas', 'ROAS', 'ratio');
  }
  return cols;
}

export interface RetailPerformance {
  daily: { key: string; metrics: RetailMetrics }[];
  categories: { key: string; metrics: RetailMetrics }[];
  states: { key: string; metrics: RetailMetrics }[];
  total: RetailMetrics;
  salesDays: number;
  adDays: number;
  notes: string[];
}
export interface RetailAdRow extends AdMetrics {
  name: string;
  campaigns: string[];
  categories: string[];
  matches: string[];
  share: number | null;
}
export interface RetailAds {
  rows: RetailAdRow[];
  total: AdMetrics;
  count: number;
  categories: string[];
  campaigns: string[];
  notes: string[];
}
