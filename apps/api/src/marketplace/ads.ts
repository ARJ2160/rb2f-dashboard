import {
  addAdBase,
  deriveAd,
  emptyAdBase,
  pct,
  type AdBase,
  type RetailAds,
  type RetailMarket,
  type RetailPeriod,
} from '@dash/shared';
import { q } from '../blinkit/reports/queries';
import { adSums, selectWindows, type Scope } from './performance';

const prefixes = { flipkart: 'fk', myntra: 'my', firstcry: 'fc', nykaa: 'nk' };
type Raw = RetailPeriod &
  AdBase & {
    name: string;
    campaign: string;
    category: string;
    match: string;
  };
type Filters = Scope & {
  term?: string | undefined;
  campaign?: string | undefined;
  sort: keyof AdBase;
  page: number;
};

// Called only for supported views. Never treat platform demand or the list
// of bid keywords as shopper search terms.
export async function breakdown(
  market: Exclude<RetailMarket, 'meesho'>,
  view: 'placements' | 'search',
  a: Filters,
  names?: Set<string>
): Promise<RetailAds> {
  const prefix = prefixes[market];
  const column = view === 'placements' ? 'placement' : market === 'firstcry' ? 'keyword' : 'search_term';
  const table = prefix + '_ad_' + column;
  const notes: string[] = [];
  const rows = await q<Raw>(
    `
    select period_from::text "from",period_to::text "to",${column} name,
      coalesce(nullif(s.campaign_name,''),s.campaign_id) campaign,
      upper(coalesce(nullif(trim(m.category),''),'UNMAPPED')) category,
      ${view === 'search' ? 'match_type' : "''::text"} match, ${adSums}
    from ${table} s left join ${prefix}_campaign_map m
      on m.profile_id=s.profile_id and m.campaign_name=s.campaign_name
    where s.profile_id=$1 and period_from >= $2 and period_to <= $3
    group by 1,2,3,4,5,6`,
    [a.profileId, a.from, a.to]
  );
  const categories = new Set<string>(),
    campaigns = new Set<string>();
  const grouped = new Map<
    string,
    { base: AdBase; campaigns: Set<string>; categories: Set<string>; matches: Set<string> }
  >();
  let total = emptyAdBase();
  const query = a.term?.toLowerCase();
  for (const r of selectWindows(rows, notes, 'ad')) {
    categories.add(r.category);
    if (r.campaign) campaigns.add(r.campaign);
    if (a.category && r.category !== a.category) continue;
    if (a.campaign && r.campaign !== a.campaign) continue;
    if (query && !r.name.toLowerCase().includes(query)) continue;
    const g = grouped.get(r.name) ?? {
      base: emptyAdBase(),
      campaigns: new Set<string>(),
      categories: new Set<string>(),
      matches: new Set<string>(),
    };
    if (r.campaign) g.campaigns.add(r.campaign);
    if (r.match) g.matches.add(r.match);
    g.categories.add(r.category);
    g.base = addAdBase(g.base, r);
    total = addAdBase(total, r);
    grouped.set(r.name, g);
  }
  const ordered = [...grouped].sort(
    ([ak, a1], [bk, b1]) => b1.base[a.sort] - a1.base[a.sort] || ak.localeCompare(bk)
  );
  const start = (a.page - 1) * 100;
  const visible = names
    ? ordered.filter(([name]) => names.has(name))
    : view === 'search'
      ? ordered.slice(start, start + 100)
      : ordered;
  const out = visible.map(([name, g]) => ({
    name,
    ...deriveAd(g.base),
    campaigns: [...g.campaigns].sort(),
    categories: [...g.categories].sort(),
    matches: [...g.matches].sort(),
    share: pct(g.base.spend, total.spend),
  }));
  return {
    rows: out,
    total: deriveAd(total),
    count: ordered.length,
    categories: [...categories].sort(),
    campaigns: [...campaigns].sort(),
    notes,
  };
}
