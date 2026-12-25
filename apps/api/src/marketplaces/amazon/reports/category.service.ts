import {
  daysInRange,
  deriveDsr,
  emptyDsrBase,
  addDsrBase,
  pct,
  type CategoryResponse,
  type DsrBase,
} from '@dash/shared';
import { sql } from 'drizzle-orm';

import { db } from '#api/db/client';
import { getAdsByAsin } from './asin-ads';
import { campaignKeySql } from './filters';
import { piActive } from './pi-sales';

const MISSING = '(missing ASIN)';

type CatSalesRow = {
  asin: string;
  sales: string;
  units: string;
  page_views: string | null;
  unvalued: string;
};

/**
 * Category-wise view (rule book §10.4): DSR columns grouped by the ASIN-mapper
 * category (§3 — a property of the ASIN, never of what is targeted).
 * Sales: Seller + Vendor per ASIN (§4). Ads: ASIN-level sources (SP/SD
 * Advertised Product + prorated SB). ASINs not in the mapper → "Unmapped";
 * rows with no ASIN in the source → "(missing ASIN)". Nothing is dropped.
 */
export async function getCategoryView(
  profileId: string,
  from: string,
  to: string,
  opts: { category?: string | undefined; asinLimit?: number } = {}
): Promise<CategoryResponse> {
  const pi = await piActive(profileId, from, to);
  const salesQuery: Promise<CatSalesRow[]> = pi
    ? db.execute<CatSalesRow>(sql`
        select s.asin,
               coalesce(sum(s.gross_sales), 0)::text as sales,
               coalesce(sum(s.gross_units), 0)::text as units,
               sum(s.indexed_glance_views)::text as page_views,
               '0' as unvalued
        from daily_pi_city_sales s
        where s.profile_id = ${profileId} and s.date between ${from} and ${to}
        group by s.asin`)
    : db.execute<CatSalesRow>(sql`
        select s.asin,
               (coalesce(sum(s.sales), 0) + coalesce(sum(s.unpriced_units * p.selling_price), 0))::text as sales,
               coalesce(sum(s.units), 0)::text as units,
               sum(s.page_views)::text as page_views,
               coalesce(sum(case when p.selling_price is null then s.unpriced_units else 0 end), 0)::text as unvalued
        from daily_asin_sales s
        left join products p on p.profile_id = s.profile_id and p.asin = s.asin
        where s.profile_id = ${profileId} and s.date between ${from} and ${to}
        group by s.asin`);
  const [sales, asinAds, cats, catAds] = await Promise.all([
    salesQuery,
    getAdsByAsin(profileId, from, to),
    db.execute<{ asin: string; category: string | null; title: string | null }>(
      sql`select asin, mapper_category as category, coalesce(mapper_title, report_title) as title from products where profile_id = ${profileId}`
    ),
    // Category-level ad metrics: SP/SB/SD Campaign reports mapped to a category
    // via the campaign mapper (campaign_dims). Orders stand in for ad units.
    db.execute<{
      category: string;
      impressions: string;
      clicks: string;
      spend: string;
      ad_sales: string;
      ad_units: string;
    }>(sql`
      select coalesce(cd.category, 'Unmapped') as category,
             coalesce(sum(c.impressions), 0) as impressions,
             coalesce(sum(c.clicks), 0) as clicks,
             coalesce(sum(c.spend), 0) as spend,
             coalesce(sum(c.ad_sales), 0) as ad_sales,
             coalesce(sum(c.ad_units), 0) as ad_units
      from daily_campaign_ads c
      left join campaign_dims cd
        on cd.profile_id = c.profile_id and cd.campaign_key = ${campaignKeySql('c.campaign_name')}
      where c.profile_id = ${profileId} and c.date between ${from} and ${to}
      group by 1`),
  ]);

  const catOf = new Map(cats.map((c) => [c.asin, c.category]));
  const titleOf = new Map(cats.map((c) => [c.asin, c.title]));
  const perAsin = new Map<string, DsrBase>();
  const addAsin = (asin: string, b: DsrBase) =>
    perAsin.set(asin, addDsrBase(perAsin.get(asin) ?? emptyDsrBase(), b));
  const category = (asin: string) => (asin === '' ? MISSING : (catOf.get(asin) ?? 'Unmapped'));

  const acc = new Map<string, { base: DsrBase; asins: Set<string> }>();
  const slot = (c: string) => {
    let v = acc.get(c);
    if (!v) acc.set(c, (v = { base: emptyDsrBase(), asins: new Set() }));
    return v;
  };
  let unvalued = 0;
  for (const r of sales) {
    const v = slot(category(r.asin));
    v.asins.add(r.asin);
    unvalued += Number(r.unvalued);
    const b = {
      ...emptyDsrBase(),
      sales: Number(r.sales),
      unitsSold: Number(r.units),
      pageViews: r.page_views == null ? null : Number(r.page_views),
    };
    v.base = addDsrBase(v.base, b);
    addAsin(r.asin, b);
  }
  // ASIN drill-down ad columns: Advertised Product / SB Attributed per ASIN.
  // These feed only the per-ASIN table below, never the category-row totals.
  for (const [asin, a] of asinAds) {
    addAsin(asin, {
      ...emptyDsrBase(),
      impressions: a.impressions,
      clicks: a.clicks,
      spends: a.spend,
      adSales: a.adSales,
      adUnits: a.adUnits,
    });
  }
  // Category-row ad columns: campaign reports mapped to category (campaign mapper).
  for (const r of catAds) {
    const v = slot(r.category);
    v.base = addDsrBase(v.base, {
      ...emptyDsrBase(),
      impressions: Number(r.impressions),
      clicks: Number(r.clicks),
      spends: Number(r.spend),
      adSales: Number(r.ad_sales),
      adUnits: Number(r.ad_units),
    });
  }

  let total = emptyDsrBase();
  for (const v of acc.values()) total = addDsrBase(total, v.base);
  const rows = [...acc.entries()]
    .map(([cat, v]) => ({
      category: cat,
      asins: v.asins.size,
      salesSharePct: pct(v.base.sales, total.sales),
      ...deriveDsr(v.base),
    }))
    .sort((a, b) => b.sales - a.sales || b.spends - a.spends);

  const notes: string[] = [];
  if (pi) notes.push('Sales & Units come from Amazon Pi (gross), the sole sales source for this profile.');
  const unmapped = rows.find((r) => r.category === 'Unmapped');
  if (unmapped && total.sales > 0) {
    const share = (unmapped.sales / total.sales) * 100;
    notes.push(
      `${unmapped.asins} ASIN(s) are not in the ASIN mapper — ${share.toFixed(1)}% of Sales is "Unmapped".${share > 50 ? ' Match rate is under 50% — refresh the mapper.' : ''}`
    );
  }
  if (unvalued > 0)
    notes.push(
      `${unvalued} Vendor shipped unit(s) have no selling price in the mapper — counted in Units, not Sales.`
    );
  const adSpendTotal = catAds.reduce((a, r) => a + Number(r.spend), 0);
  if (adSpendTotal > 0.5)
    notes.push(
      'Category ad columns come from the SP/SB/SD Campaign reports mapped by the campaign mapper; the ASIN table below uses the Advertised Product / SB Attributed reports, so per-ASIN ad totals need not sum exactly to the category row.'
    );
  const unmappedAds = catAds.find((r) => r.category === 'Unmapped');
  if (unmappedAds && Number(unmappedAds.spend) > 0.5)
    notes.push(
      `₹${Number(unmappedAds.spend).toFixed(2)} ad spend is on campaigns with no campaign-mapper category ("Unmapped") — add them to the campaign mapper to split by category.`
    );

  const allAsins = [...perAsin.entries()]
    .map(([asin, b]) => ({
      asin,
      title: asin ? (titleOf.get(asin) ?? null) : '(ASIN missing in source report)',
      category: category(asin),
      ...deriveDsr(b),
    }))
    .filter((r) => !opts.category || r.category === opts.category)
    .sort((a, b) => b.sales - a.sales || b.spends - a.spends || a.asin.localeCompare(b.asin));

  return {
    profileId,
    from,
    to,
    days: daysInRange(from, to),
    total: deriveDsr(total),
    rows,
    asinRows: allAsins.slice(0, opts.asinLimit ?? 1000),
    asinTotal: allAsins.length,
    categories: rows.map((r) => r.category).sort(),
    notes,
  };
}
