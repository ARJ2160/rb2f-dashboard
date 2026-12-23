import {
  daysInRange,
  retailMetrics,
  type RetailBase,
  type RetailCoverage,
  type RetailMarket,
  type RetailPerformance,
  type RetailPeriod,
} from '@dash/shared';
import { q } from '../blinkit/reports/queries';
import { getFkDims } from '../flipkart/reports/dims';
import { getMyDims } from '../myntra/reports/dims';
import { resolvedStyleSales } from '../myntra/reports/sales-source';
import { getNkDims } from '../nykaa/reports/dims';
import { meeshoItems, meeshoNet } from '../meesho/reports/sources';
import { getMeDims } from '../meesho/reports/dims';
import { getFcDims } from '../firstcry/reports/dims';

// Identifiers are fixed here. All request values are query parameters.
const sources = {
  flipkart: {
    sales: 'fk_daily_fsn_sales',
    net: 'fk_daily_fsn_returns',
    id: 'fsn',
    map: 'fk_fsn_map',
    product: 'fk_ad_fsn',
    campaign: 'fk_ad_campaign',
    other: ['fk_ad_placement', 'fk_ad_search_term', 'fk_ad_keyword'],
    dims: getFkDims,
  },
  myntra: {
    sales: 'my_daily_style_sales',
    net: null,
    id: 'style_id',
    map: 'my_style_map',
    product: 'my_ad_product',
    campaign: 'my_ad_campaign',
    other: ['my_ad_placement', 'my_ad_search_term', 'my_ad_targeting', 'my_top_search_terms'],
    dims: getMyDims,
  },
  nykaa: {
    sales: 'nk_daily_sku_sales',
    net: null,
    id: 'sku',
    map: 'nk_sku_map',
    product: 'nk_ad_sku',
    campaign: 'nk_ad_campaign',
    other: ['nk_ad_placement', 'nk_sku_sov'],
    dims: getNkDims,
  },
  firstcry: {
    sales: 'fc_daily_sku_sales',
    net: null,
    id: 'sku',
    map: 'fc_sku_map',
    product: 'fc_ad_product',
    campaign: null,
    other: ['fc_ad_category', 'fc_ad_keyword'],
    dims: getFcDims,
  },
  meesho: {
    sales: 'me_daily_sku_sales',
    net: 'me_order_agg',
    id: 'sku',
    map: meeshoItems,
    product: null,
    campaign: null,
    other: [],
    dims: getMeDims,
  },
};

export type Scope = RetailPeriod & { profileId: string; category?: string | undefined };
const cat = "upper(coalesce(nullif(trim(m.category),''),'UNMAPPED'))";
const periodFields = 'period_from::text "from", period_to::text "to"';
const periodWhere = 's.profile_id=$1 and s.period_from >= $2 and s.period_to <= $3';
export const adSums =
  'sum(impressions) impressions, sum(clicks) clicks, sum(spend) spend, sum(ad_sales) "adSales", sum(ad_units) "adUnits"';

export async function coverage(market: RetailMarket, profileId: string): Promise<RetailCoverage> {
  const { sales, net, product, campaign, other, dims } = sources[market];
  const dates = [sales, net]
    .filter(Boolean)
    .map((t) => `select min(date) f, max(date) t from ${t} where profile_id=$1`);
  const ads = [product, campaign, ...other]
    .filter(Boolean)
    .map((t) => `select distinct ${periodFields} from ${t} where profile_id=$1`);
  if (market === 'meesho')
    ads.push('select distinct date::text "from", date::text "to" from me_manual_ads where profile_id=$1');
  const [[span], periods, d, summaryRows] = await Promise.all([
    q<{ from: string | null; to: string | null; gross: boolean }>(
      `select min(f)::text "from", max(t)::text "to", exists(select 1 from ${sales} where profile_id=$1) gross from (${dates.join(' union all ')}) dates`,
      [profileId]
    ),
    q<RetailPeriod>(ads.join(' union ') + ' order by 2 desc,1', [profileId]),
    dims(profileId),
    market === 'myntra'
      ? q<RetailPeriod & { category: string }>(
          `select distinct ${periodFields},upper(trim(category)) category from my_sales_summary where profile_id=$1 order by 2 desc`,
          [profileId]
        )
      : [],
  ]);
  const summaries = [
    ...new Map(summaryRows.map((r) => [r.from + r.to, { from: r.from, to: r.to }])).values(),
  ];
  const categories = [
    ...new Set([...d.categories, ...summaryRows.map((r) => r.category).filter(Boolean)]),
  ].sort();
  const latest =
    [span?.to, periods[0]?.to, summaries[0]?.to]
      .filter((s): s is string => !!s)
      .sort()
      .at(-1) ?? null;
  return {
    hasGross: !!span?.gross || summaries.length > 0,
    sales: span?.from && span.to ? { from: span.from, to: span.to } : null,
    periods,
    summaries,
    categories,
    latest,
  };
}

// A full-month export and a weekly export can describe the same sales. Never
// sum overlapping windows or prorate a summary across dates. Prefer the widest.
export function selectWindows<T extends RetailPeriod>(
  rows: T[],
  notes: string[],
  source: string,
  preferCompleteDays = false
): T[] {
  const windows = new Map<string, T[]>();
  for (const row of rows) {
    const id = row.from + row.to;
    const list = windows.get(id) ?? [];
    list.push(row);
    windows.set(id, list);
  }
  // A multi-day product summary must not suppress a complete daily campaign
  // series. Keep the original summary if any day is missing.
  if (preferCompleteDays) {
    const days = [...windows.values()].map((group) => group[0]!).filter((p) => p.from === p.to);
    for (const [id, group] of windows) {
      const p = group[0]!;
      if (
        p.from !== p.to &&
        days.filter((d) => d.from >= p.from && d.from <= p.to).length === daysInRange(p.from, p.to)
      ) {
        windows.delete(id);
      }
    }
  }
  const sorted = [...windows.values()].sort(
    ([a], [b]) => daysInRange(b!.from, b!.to) - daysInRange(a!.from, a!.to) || a!.from.localeCompare(b!.from)
  );
  const kept: RetailPeriod[] = [];
  const out: T[] = [];
  for (const group of sorted) {
    const p = group[0]!;
    if (kept.some((k) => k.from <= p.to && k.to >= p.from)) continue;
    kept.push(p);
    for (const r of group) out.push(r);
  }
  if (kept.length < windows.size)
    notes.push(
      `Excluded ${windows.size - kept.length} overlapping ${source} export(s). Wider windows take priority. Choose a narrower range to inspect an individual export.`
    );
  return out;
}

type Fact = RetailPeriod & { category: string; state?: string; source?: string } & RetailBase;
type Group = Map<string, RetailBase>;
function add(group: Group, key: string, fact: RetailBase) {
  const base = group.get(key) ?? {};
  for (const [k, v] of Object.entries(fact)) {
    if (typeof v !== 'number') continue;
    const field = k as keyof RetailBase;
    base[field] = (base[field] ?? 0) + v;
  }
  group.set(key, base);
}
const output = (group: Group) => [...group].map(([key, base]) => ({ key, metrics: retailMetrics(base) }));
const bySales = (a: { metrics: RetailBase }, b: { metrics: RetailBase }) =>
  (b.metrics.sales ?? 0) - (a.metrics.sales ?? 0) || (b.metrics.spend ?? 0) - (a.metrics.spend ?? 0);

async function salesFacts(market: RetailMarket, params: string[], notes: string[]) {
  const { sales, net, id, map } = sources[market];
  const join = `left join ${map} m on m.profile_id=s.profile_id and m.${id}=s.${id}`;
  const where = 's.profile_id=$1 and s.date between $2 and $3';
  const daily = 's.date::text "from", s.date::text "to"';
  const state = market === 'myntra' || market === 'meesho' ? 's.state' : "''::text";
  const metrics =
    market === 'flipkart'
      ? 'sum(s.revenue_gross) sales, sum(s.impressions_total) "trafficImpr", sum(s.clicks_total) "trafficClicks"'
      : 'sum(s.revenue) sales';
  const table =
    market === 'nykaa'
      ? `(select distinct on (date,sku) * from nk_daily_sku_sales where profile_id=$1 and date between $2 and $3
        order by date,sku,(source='seller') desc)`
      : sales;
  const grossSource = market === 'myntra' ? `${resolvedStyleSales} s` : `${table} s ${join}`;
  const grossCategory = market === 'myntra' ? 's.category' : cat;
  const [gross, returns, summaries] = await Promise.all([
    q<Fact>(
      `select ${daily}, ${grossCategory} category, ${state} state, ${metrics}, sum(s.units) units
      from ${grossSource} where ${where} group by 1,2,3,4`,
      params
    ),
    net
      ? q<Fact>(
          `select ${daily}, ${cat} category, sum(s.net_revenue) "netSales", sum(s.net_units) "netUnits",
      ${
        market === 'meesho'
          ? 'sum(s.returned_units) returned, sum(s.cancelled_units) cancelled, sum(s.rto_units) rto'
          : 'sum(s.returns_units) returned, sum(s.cancellations_units) cancelled'
      }
      from ${market === 'meesho' ? meeshoNet : net} s ${join} where ${where} group by 1,2,3`,
          params
        )
      : [],
    market === 'myntra'
      ? q<Fact>(
          `select ${periodFields}, upper(coalesce(nullif(trim(m.category),''),nullif(trim(s.category),''),'UNMAPPED')) category,
      s.state, sum(s.revenue) sales, sum(s.units) units from my_sales_summary s ${join} where ${periodWhere} group by 1,2,3,4`,
          params
        )
      : [],
  ]);
  if (summaries.length) {
    const days = [...new Set(gross.map((g) => g.from))];
    const unique = summaries.filter((r) => !days.some((d) => d >= r.from && d <= r.to));
    if (unique.length < summaries.length)
      notes.push('Daily style sales take priority over overlapping state summaries.');
    gross.push(...selectWindows(unique, notes, 'state sales'));
  }
  return [...gross, ...returns];
}

async function adFacts(market: RetailMarket, params: string[], notes: string[]) {
  const { product, campaign, map, id } = sources[market];
  if (!product)
    return q<Fact>(
      `select date::text "from",date::text "to",'UNMAPPED' category, 'POC' source, ${adSums}
    from me_manual_ads where profile_id=$1 and date between $2 and $3 group by date`,
      params
    );
  const itemSql = `select ${periodFields}, ${cat} category, 'product' source, ${adSums}
    from ${product} s left join ${map} m on m.profile_id=s.profile_id and m.${id}=s.${id}
    where ${periodWhere} group by 1,2,3`;
  const secondarySql = campaign
    ? `select ${periodFields}, ${cat} category, 'campaign' source, ${adSums} from ${campaign} s
      left join ${campaign.replace('_ad_campaign', '_campaign_map')} m on m.profile_id=s.profile_id and m.campaign_name=s.campaign_name
      where ${periodWhere} group by 1,2,3`
    : `select ${periodFields},upper(trim(category)) category,'category' source,${adSums}
       from fc_ad_category s where ${periodWhere} group by 1,2,3`;
  const rows = await q<Fact>(itemSql + ' union all ' + secondarySql, params);
  // These exports describe the same ad activity at different grains.
  // Pick once per window before applying the category filter.
  const preferred = market === 'firstcry' ? 'category' : 'product';
  const hasPreferred = new Set(rows.filter((r) => r.source === preferred).map((r) => r.from + r.to));
  return selectWindows(
    rows.filter((r) => r.source === preferred || !hasPreferred.has(r.from + r.to)),
    notes,
    'ad',
    market === 'flipkart' || market === 'myntra'
  );
}

export async function performance(market: RetailMarket, a: Scope): Promise<RetailPerformance> {
  const notes: string[] = [];
  const params = [a.profileId, a.from, a.to];
  const [sales, ads] = await Promise.all([salesFacts(market, params, notes), adFacts(market, params, notes)]);
  const daily: Group = new Map(),
    categories: Group = new Map(),
    states: Group = new Map(),
    total: Group = new Map();
  const adPeriods = new Map<string, RetailPeriod>(),
    salesPeriods = new Map<string, RetailPeriod>();
  const matches = (r: Fact) => !a.category || r.category === a.category;
  for (const r of sales.filter(matches)) {
    add(total, 'all', r);
    add(categories, r.category, r);
    if (r.sales != null) salesPeriods.set(r.from + r.to, r);
    if (r.from === r.to) add(daily, r.from, r);
    if (market === 'myntra' || (market === 'meesho' && r.sales != null)) add(states, r.state || 'Unknown', r);
  }
  for (const r of ads.filter(matches)) {
    if (market === 'meesho' && a.category) continue;
    add(total, 'all', r);
    if (market !== 'meesho') add(categories, r.category, r);
    if (r.from === r.to) add(daily, r.from, r);
    adPeriods.set(r.from + r.to, r);
  }
  if ([...salesPeriods.values()].some((p) => p.from !== p.to))
    notes.push(
      'State summaries contribute to period totals only. Upload dated style sales for daily and product detail.'
    );
  if ([...adPeriods.values()].some((p) => p.from !== p.to))
    notes.push('Totals include undated ad summaries. Daily rows show only ads with a reporting date.');
  if (market === 'nykaa')
    notes.push('Seller Portal sales take priority over Fashion MIS for the same SKU and day.');
  if (market === 'meesho')
    notes.push(
      'Net sales count delivered orders. The Orders report takes priority over BR statuses for the same SKU and day. POC advertising is account-level only.'
    );
  const count = (periods: Map<string, RetailPeriod>) =>
    [...periods.values()].reduce((n, p) => n + daysInRange(p.from, p.to), 0);
  const salesDays = count(salesPeriods),
    adDays = count(adPeriods);
  if (adDays > 0 && adDays < daysInRange(a.from, a.to))
    notes.push(
      `Advertising covers ${adDays} of ${daysInRange(a.from, a.to)} days from ${a.from} to ${a.to}. Spend and TACoS reflect the available exports.`
    );
  return {
    daily: output(daily).sort((a, b) => b.key.localeCompare(a.key)),
    categories: output(categories).sort(bySales),
    states:
      market === 'meesho' && states.size === 1 && states.has('Unknown') ? [] : output(states).sort(bySales),
    total: retailMetrics(total.get('all') ?? {}),
    salesDays,
    adDays,
    notes,
  };
}
