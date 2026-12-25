import type { AdChannel } from '@dash/shared';
import { and, between, eq, sql } from 'drizzle-orm';

import { db } from '#api/db/client';
import { dailyCampaignAds } from '#api/db/schema';

export interface AdSums {
  impressions: number;
  clicks: number;
  spend: number;
  adSales: number;
  adUnits: number;
}

export type AdSource = 'asin' | 'campaign';

export interface DayChannelAds extends AdSums {
  source: AdSource;
}

export interface AdMetrics {
  /** date -> channel -> metrics used for reporting */
  byDate: Map<string, Partial<Record<AdChannel, DayChannelAds>>>;
  /** Kept for API shape; always 0 now that ad metrics come from the campaign reports (no §5 proration). */
  sbUnallocatedSpend: number;
  sbUnmatchedCampaigns: number;
}

const zero = (): AdSums => ({ impressions: 0, clicks: 0, spend: 0, adSales: 0, adUnits: 0 });
const toSums = (r: {
  impressions: unknown;
  clicks: unknown;
  spend: unknown;
  adSales: unknown;
  adUnits: unknown;
}): AdSums => ({
  impressions: Number(r.impressions ?? 0),
  clicks: Number(r.clicks ?? 0),
  spend: Number(r.spend ?? 0),
  adSales: Number(r.adSales ?? 0),
  adUnits: Number(r.adUnits ?? 0),
});

/** Same normalisation as the campaign mapper join: case-, space- and padding-insensitive. */
const campaignKey = (col: string) => sql.raw(`lower(regexp_replace(btrim(${col}), '\\s+', ' ', 'g'))`);

/**
 * Ad-side metrics per day per channel, sourced from the SP / SB / SD
 * **Campaign reports** (`daily_campaign_ads`). When a category filter is
 * applied, each campaign is attributed to its category via the campaign
 * mapper (`campaign_dims`, which prefers the campaign-mapper category).
 *
 * The campaign reports carry Orders, not Units, so `adUnits` here is the
 * campaign report's order count (product decision, Nov 2026). Per-ASIN ad
 * metrics (Advertised Product / SB Attributed Purchases) are used only for
 * the ASIN-level drill-down (see `getAdsByAsin`), never for these day/channel
 * totals, so DSR / Category / Ads Analysis all tie to the campaign reports.
 */
export async function getAdMetrics(
  profileId: string,
  from: string,
  to: string,
  category?: string
): Promise<AdMetrics> {
  // Category filter: the campaign's category from campaign_dims (campaign mapper).
  const campCat = category
    ? sql`and coalesce((select cd.category from campaign_dims cd where cd.profile_id = ${dailyCampaignAds.profileId} and cd.campaign_key = ${campaignKey('daily_campaign_ads.campaign_name')}), 'Unmapped') = ${category}`
    : sql``;

  const campRows = await db
    .select({
      date: dailyCampaignAds.date,
      channel: dailyCampaignAds.channel,
      impressions: sql<string>`sum(${dailyCampaignAds.impressions})`,
      clicks: sql<string>`sum(${dailyCampaignAds.clicks})`,
      spend: sql<string>`sum(${dailyCampaignAds.spend})`,
      adSales: sql<string>`sum(${dailyCampaignAds.adSales})`,
      adUnits: sql<string>`sum(${dailyCampaignAds.adUnits})`,
    })
    .from(dailyCampaignAds)
    .where(
      and(
        eq(dailyCampaignAds.profileId, profileId),
        between(dailyCampaignAds.date, from, to),
        sql`true ${campCat}`
      )
    )
    .groupBy(dailyCampaignAds.date, dailyCampaignAds.channel);

  const byDate: AdMetrics['byDate'] = new Map();
  for (const r of campRows) {
    const ch = r.channel as AdChannel;
    const m = byDate.get(r.date) ?? {};
    m[ch] = { ...toSums(r), source: 'campaign' };
    byDate.set(r.date, m);
  }

  return { byDate, sbUnallocatedSpend: 0, sbUnmatchedCampaigns: 0 };
}

export function sumChannels(m: Partial<Record<AdChannel, AdSums>> | undefined): AdSums {
  const out = zero();
  for (const v of Object.values(m ?? {})) {
    out.impressions += v.impressions;
    out.clicks += v.clicks;
    out.spend += v.spend;
    out.adSales += v.adSales;
    out.adUnits += v.adUnits;
  }
  return out;
}
