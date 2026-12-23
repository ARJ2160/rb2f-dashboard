import type {
  CategoryResponse,
  CoverageResponse,
  DsrResponse,
  DurMetric,
  DurResponse,
  AdsResponse,
  HarvestResponse,
  HourlyResponse,
  PlacementResponse,
  SearchTermResponse,
  SqpResponse,
  StateResponse,
  SummaryResponse,
  SummaryCompareResponse,
  NegationsResponse,
  TermRulesResponse,
  TermActionGrain,
  TermRule,
  BidActionsResponse,
  SearchRankResponse,
  GlanceViewsResponse,
  KeywordSovResponse,
} from '@dash/shared';
import { API_URL, json, qs } from '@/lib/http';

export async function getDsr(
  profileId: string,
  from: string,
  to: string,
  category = ''
): Promise<DsrResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/dsr?${qs({ profileId, from, to, category })}`, { cache: 'no-store' })
  );
}

export async function getDur(
  profileId: string,
  from: string,
  to: string,
  metric: DurMetric,
  category = ''
): Promise<DurResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/dur?${qs({ profileId, from, to, metric, category })}`, {
      cache: 'no-store',
    })
  );
}

export async function getSummary(
  profileId: string,
  f: { asOf?: string; category?: string } = {}
): Promise<SummaryResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/summary?${qs({ profileId, ...f })}`, { cache: 'no-store' })
  );
}

export async function getSummaryCompare(
  profileId: string,
  f: { aFrom: string; aTo: string; bFrom: string; bTo: string; category?: string }
): Promise<SummaryCompareResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/summary-compare?${qs({ profileId, ...f })}`, { cache: 'no-store' })
  );
}

export async function getCoverage(profileId: string): Promise<CoverageResponse> {
  return json(await fetch(`${API_URL}/api/reports/coverage?${qs({ profileId })}`, { cache: 'no-store' }));
}

export type Filters = Record<string, string | undefined>;

export async function getCategory(
  profileId: string,
  from: string,
  to: string,
  f: Filters = {}
): Promise<CategoryResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/category?${qs({ profileId, from, to, ...f })}`, { cache: 'no-store' })
  );
}

export async function getAds(profileId: string, from: string, to: string, f: Filters): Promise<AdsResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/ads?${qs({ profileId, from, to, ...f })}`, { cache: 'no-store' })
  );
}

export async function getHourly(
  profileId: string,
  from: string,
  to: string,
  f: Filters
): Promise<HourlyResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/hourly?${qs({ profileId, from, to, ...f })}`, { cache: 'no-store' })
  );
}

export async function getNegations(
  profileId: string,
  from: string,
  to: string,
  f: Filters = {}
): Promise<NegationsResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/negations?${qs({ profileId, from, to, ...f })}`, {
      cache: 'no-store',
    })
  );
}

export async function getTermRules(
  profileId: string,
  from: string,
  to: string,
  grain: TermActionGrain,
  rules: TermRule[],
  f: Filters = {}
): Promise<TermRulesResponse> {
  return json(
    await fetch(
      `${API_URL}/api/reports/term-rules?${qs({ profileId, from, to, grain, rules: JSON.stringify(rules), ...f })}`,
      {
        cache: 'no-store',
      }
    )
  );
}

export async function getBidActions(
  profileId: string,
  from: string,
  to: string,
  f: Filters = {}
): Promise<BidActionsResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/bid-actions?${qs({ profileId, from, to, ...f })}`, {
      cache: 'no-store',
    })
  );
}

export async function getSearchRank(profileId: string): Promise<SearchRankResponse> {
  return json(await fetch(`${API_URL}/api/reports/search-rank?${qs({ profileId })}`, { cache: 'no-store' }));
}

export async function getGlanceViews(
  profileId: string,
  f: { from?: string; to?: string; category?: string } = {}
): Promise<GlanceViewsResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/glance-views?${qs({ profileId, ...f })}`, { cache: 'no-store' })
  );
}

export async function getKeywordSov(
  profileId: string,
  f: { duration?: string; date?: string; keywordType?: string } = {}
): Promise<KeywordSovResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/keyword-sov?${qs({ profileId, ...f })}`, { cache: 'no-store' })
  );
}

export async function getBrandTerms(profileId: string): Promise<{ terms: string[] }> {
  return json(await fetch(`${API_URL}/api/reports/brand-terms?${qs({ profileId })}`, { cache: 'no-store' }));
}

export async function saveBrandTerms(profileId: string, terms: string[]): Promise<{ terms: string[] }> {
  return json(
    await fetch(`${API_URL}/api/reports/brand-terms?${qs({ profileId })}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ terms }),
    })
  );
}

export async function getSearchTerms(
  profileId: string,
  from: string,
  to: string,
  f: Filters
): Promise<SearchTermResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/search-terms?${qs({ profileId, from, to, ...f })}`, {
      cache: 'no-store',
    })
  );
}

export async function getPlacements(
  profileId: string,
  from: string,
  to: string,
  f: Filters
): Promise<PlacementResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/placements?${qs({ profileId, from, to, ...f })}`, {
      cache: 'no-store',
    })
  );
}

export async function getStates(
  profileId: string,
  from: string,
  to: string,
  f: Filters
): Promise<StateResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/states?${qs({ profileId, from, to, ...f })}`, { cache: 'no-store' })
  );
}

/** Search Query Performance for one reporting period (newest when periodStart is empty). */
export async function getSqp(profileId: string, f: Filters): Promise<SqpResponse> {
  return json(await fetch(`${API_URL}/api/reports/sqp?${qs({ profileId, ...f })}`, { cache: 'no-store' }));
}

/** Keyword harvesting: SP / SB search terms with orders that aren't manual targets yet. */
export async function getHarvest(profileId: string, f: Filters): Promise<HarvestResponse> {
  return json(
    await fetch(`${API_URL}/api/reports/harvest?${qs({ profileId, ...f })}`, { cache: 'no-store' })
  );
}
