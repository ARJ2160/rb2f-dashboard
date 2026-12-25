import {
  addAdBase,
  deriveAd,
  emptyAdBase,
  pct,
  type AdBase,
  type AdGroupRow,
  type AdsResponse,
} from '@dash/shared';
import { sql, type SQL } from 'drizzle-orm';

import { db } from '#api/db/client';
import { getBrandTerms } from './dims';
import { adFilterOptions, dimsJoin, dimsWhere, toBase, type AdFilters, type Agg } from './filters';

const ORDER = {
  adTypes: ['SP', 'SB', 'SBV', 'SD', 'SDV', 'Unknown'],
  targeting: ['Keyword', 'Product', 'Category', 'Auto', 'Audience', 'Other'],
  branding: ['Branded', 'Competitor', 'Generic'],
};

function group(rows: Array<Agg & { key: string; n: string }>, order: string[]) {
  const total: AdBase = rows.reduce((a, r) => addAdBase(a, toBase(r)), emptyAdBase());
  const out: AdGroupRow[] = rows
    .map((r) => ({
      key: r.key,
      count: Number(r.n),
      spendSharePct: pct(Number(r.spend), total.spend),
      ...deriveAd(toBase(r)),
    }))
    .sort((a, b) => (order.indexOf(a.key) + 1 || 99) - (order.indexOf(b.key) + 1 || 99) || b.spend - a.spend);
  return { total: deriveAd(total), rows: out };
}

/**
 * Ads analysis — every breakdown comes from the SP / SB / SD **Campaign
 * reports** (`daily_campaign_ads`), attributed via the campaign mapper
 * (`campaign_dims`):
 *   Ad types (SP / SB / SBV / SD / SDV)   — cd.ad_type (mapper Type, else channel)
 *   Targeting (Keyword / Product / …)     — cd.targeting (mapper KT/PT/CT/Auto/…)
 *   Branded / Competitor / Generic        — cd.branding (mapper Branded flag)
 *
 * Because all three read the same campaign-report rows, their totals tie to
 * each other and to the DSR ad totals. Orders stand in for ad units (campaign
 * reports carry no Units column).
 */
export async function getAds(
  profileId: string,
  from: string,
  to: string,
  f: AdFilters
): Promise<AdsResponse> {
  const terms = await getBrandTerms(profileId);
  const conds = dimsWhere(f);
  const where = sql`c.profile_id = ${profileId} and c.date between ${from} and ${to}${
    conds.length ? sql` and ${sql.join(conds, sql` and `)}` : sql``
  }`;

  const groupBy = (keyExpr: SQL) =>
    db.execute<Agg & { key: string; n: string }>(sql`
      select ${keyExpr} as key, count(distinct c.campaign_name) as n,
             sum(c.impressions) as impressions, sum(c.clicks) as clicks, sum(c.spend) as spend,
             sum(c.ad_sales) as ad_sales, sum(c.ad_units) as ad_units
      from daily_campaign_ads c ${dimsJoin('c')}
      where ${where}
      group by 1`);

  const [adTypes, targeting, branding, options] = await Promise.all([
    groupBy(sql`coalesce(cd.ad_type, upper(c.channel))`),
    groupBy(sql`coalesce(cd.targeting, 'Other')`),
    groupBy(sql`coalesce(cd.branding, 'Generic')`),
    adFilterOptions(profileId),
  ]);

  const notes: string[] = [
    'Ad types, Targeting (campaign mapper: KT -> Keyword, PT -> Product, CT -> Category, …) and Branded / Competitor / Generic all come from the SP/SB/SD Campaign reports, so every breakdown ties to the DSR ad totals.',
    'Ad Units are the campaign reports\' order counts (campaign reports carry no Units column).',
  ];
  if (!terms.length)
    notes.push('No brand terms set — Branded falls back to the campaign mapper flag and your own ASINs.');

  return {
    profileId,
    from,
    to,
    adTypes: group(adTypes, ORDER.adTypes),
    targeting: group(targeting, ORDER.targeting),
    branding: group(branding, ORDER.branding),
    brandTerms: terms,
    filterOptions: options,
    notes,
  };
}
