import { Router } from 'express';
import { z } from 'zod';

import { profileIdSchema, rangeQuerySchema } from '#api/lib/params';
import { getAds } from './ads.service';
import { getCategoryView } from './category.service';
import { getCoverage } from './coverage.service';
import { ensureDims, getBrandTerms, markDimsStale, rebuildCampaignDims, setBrandTerms } from './dims';
import { getDsr } from './dsr.service';
import { getDur } from './dur.service';
import { getHarvest } from './harvest.service';
import { getHourly } from './hourly.service';
import { getPlacements } from './placements.service';
import { getSearchTerms } from './search-terms.service';
import { getSqp } from './sqp.service';
import { DEFAULT_MIN_BRAND_CLICKS } from './sqp-scoring';
import { getStates } from './states.service';
import { getSummary, getSummaryCompare } from './summary.service';
import { getBidActions, getNegations, getTermRules } from './targeting.service';
import { getSearchRank } from './search-rank.service';
import { getGlanceViews } from './glance-views.service';
import { getKeywordSov } from './keyword-sov.service';

export const reportsRouter = Router();

const optText = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => (v ? v : undefined));
const adFilters = z.object({ category: optText, adType: optText, targeting: optText, branding: optText });

const ruleMetric = z.enum([
  'impressions',
  'clicks',
  'spend',
  'adSales',
  'adUnits',
  'orders',
  'ctrPct',
  'cpc',
  'crPct',
  'acosPct',
  'roas',
]);
const ruleSchema = z.object({ metric: ruleMetric, op: z.enum(['gte', 'lte']), value: z.number().finite() });
/** `rules` arrives as a JSON array string on the query; parse then validate (empty / malformed → []). */
function parseRules(raw: string | undefined) {
  if (!raw) return [];
  try {
    return z.array(ruleSchema).max(20).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}
const num = (def: number, min: number, max: number) => z.coerce.number().min(min).max(max).default(def);

/**
 * Build campaign filters / search-term classes if they're missing, then run
 * the report. A failed rebuild doesn't block the report — it's shown in notes.
 */
async function withDims<T extends { notes: string[] }>(profileId: string, run: () => Promise<T>): Promise<T> {
  const err = await ensureDims(profileId);
  const out = await run();
  if (err)
    out.notes.unshift(
      `Couldn't build the campaign filters / Branded-Competitor-Generic classes (${err}). Filters and branding may be incomplete — check the API log.`
    );
  return out;
}

/** GET /api/reports/dsr?profileId&from&to&category */
reportsRouter.get('/dsr', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const { category } = z.object({ category: optText }).parse(req.query);
  res.json(await withDims(q.profileId, () => getDsr(q.profileId, q.from, q.to, category)));
});

/** GET /api/reports/dur?profileId&from&to&metric=units|orders&category */
reportsRouter.get('/dur', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const { metric, category } = z
    .object({ metric: z.enum(['units', 'orders']).default('units'), category: optText })
    .parse(req.query);
  res.json(await getDur(q.profileId, q.from, q.to, metric, category));
});

/** GET /api/reports/summary?profileId&asOf&category — MoM / WoW summary (asOf defaults to the latest day with data). */
reportsRouter.get('/summary', async (req, res) => {
  const o = z
    .object({
      profileId: profileIdSchema,
      asOf: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'asOf must be YYYY-MM-DD')
        .optional()
        .or(z.literal('').transform(() => undefined)),
      category: optText,
    })
    .parse(req.query);
  res.json(
    await withDims(o.profileId, () => getSummary(o.profileId, { asOf: o.asOf, category: o.category }))
  );
});

/** GET /api/reports/summary-compare?profileId&aFrom&aTo&bFrom&bTo&category — MoM / WoW custom A-vs-B compare. */
reportsRouter.get('/summary-compare', async (req, res) => {
  const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates must be YYYY-MM-DD');
  const o = z
    .object({ profileId: profileIdSchema, aFrom: iso, aTo: iso, bFrom: iso, bTo: iso, category: optText })
    .parse(req.query);
  res.json(await withDims(o.profileId, () => getSummaryCompare(o.profileId, o)));
});

/** GET /api/reports/search-rank?profileId — Amazon Pi monthly search rank per ASIN. */
reportsRouter.get('/search-rank', async (req, res) => {
  const o = z.object({ profileId: profileIdSchema }).parse(req.query);
  res.json(await getSearchRank(o.profileId));
});

/** GET /api/reports/glance-views?profileId&from&to&category — Amazon Pi ASIN glance views. */
reportsRouter.get('/glance-views', async (req, res) => {
  const iso = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional();
  const o = z.object({ profileId: profileIdSchema, from: iso, to: iso, category: optText }).parse(req.query);
  res.json(await getGlanceViews(o.profileId, o));
});

/** GET /api/reports/keyword-sov?profileId&duration&date&keywordType — Amazon Pi keyword SOV. */
reportsRouter.get('/keyword-sov', async (req, res) => {
  const o = z
    .object({ profileId: profileIdSchema, duration: optText, date: optText, keywordType: optText })
    .parse(req.query);
  res.json(await getKeywordSov(o.profileId, o));
});

/** GET /api/reports/coverage?profileId — uploaded date ranges per source + mapper match rate. */
reportsRouter.get('/coverage', async (req, res) => {
  const { profileId } = z.object({ profileId: profileIdSchema }).parse(req.query);
  res.json(await getCoverage(profileId));
});

/** GET /api/reports/category?profileId&from&to&category — rule book §10.4 (+ ASIN table) */
reportsRouter.get('/category', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const { category } = z.object({ category: optText }).parse(req.query);
  res.json(await withDims(q.profileId, () => getCategoryView(q.profileId, q.from, q.to, { category })));
});

/** GET /api/reports/search-terms?…&channel&q&category&adType&targeting&branding&sort&limit */
reportsRouter.get('/search-terms', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters
    .extend({
      channel: z.enum(['all', 'sp', 'sb', 'sd']).default('all'),
      q: optText,
      sort: z.enum(['spend', 'adSales', 'clicks', 'impressions', 'adUnits']).default('spend'),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
    })
    .parse(req.query);
  res.json(await withDims(q.profileId, () => getSearchTerms(q.profileId, q.from, q.to, o)));
});

/**
 * GET /api/reports/sqp?profileId&periodStart&periodEnd&view=opportunities|report&q&launchIn&targeted&strength&sort&minClicks&limit
 * Search Query Performance by whole reporting period (newest when none given).
 */
reportsRouter.get('/sqp', async (req, res) => {
  const isoOpt = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal('').transform(() => undefined));
  const o = z
    .object({
      profileId: profileIdSchema,
      periodStart: isoOpt,
      periodEnd: isoOpt,
      view: z.enum(['opportunities', 'report']).default('opportunities'),
      q: optText,
      launchIn: z
        .enum(['SP', 'SB', 'SP & SB'])
        .optional()
        .or(z.literal('').transform(() => undefined)),
      targeted: z
        .enum(['Not Targeted', 'SP', 'SB', 'SP & SB'])
        .optional()
        .or(z.literal('').transform(() => undefined)),
      strength: z
        .enum(['Strong', 'Medium', 'Low'])
        .optional()
        .or(z.literal('').transform(() => undefined)),
      sort: z
        .enum([
          'strength',
          'volume',
          'acos',
          'spend',
          'impressionShare',
          'clickShare',
          'cartAddShare',
          'purchaseShare',
          'purchasesBrand',
        ])
        .default('strength'),
      // Clamped: 0 would turn every one-click fluke into an "opportunity".
      minClicks: z.coerce.number().int().min(1).max(500).default(DEFAULT_MIN_BRAND_CLICKS),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
    })
    .parse(req.query);
  const { profileId, ...opts } = o;
  res.json(await getSqp(profileId, opts));
});

/** GET /api/reports/harvest?profileId&days=7|30|60&minOrders&q&harvestInto&performingIn&kind&sort&limit — keyword harvesting. */
reportsRouter.get('/harvest', async (req, res) => {
  const ch = z
    .enum(['SP', 'SB', 'SP & SB'])
    .optional()
    .or(z.literal('').transform(() => undefined));
  const o = z
    .object({
      profileId: profileIdSchema,
      days: z.coerce
        .number()
        .pipe(z.union([z.literal(7), z.literal(30), z.literal(60)]))
        .default(30),
      minOrders: z.coerce.number().int().min(1).max(1000).default(2),
      q: optText,
      harvestInto: ch,
      performingIn: ch,
      kind: z
        .enum(['Keyword', 'ASIN'])
        .optional()
        .or(z.literal('').transform(() => undefined)),
      sort: z.enum(['orders', 'adSales', 'spend', 'acos', 'cvr']).default('orders'),
      limit: z.coerce.number().int().min(1).max(2000).default(500),
    })
    .parse(req.query);
  const { profileId, ...opts } = o;
  res.json(await getHarvest(profileId, opts));
});

/** GET /api/reports/placements?…&channel&category&adType&targeting&branding */
reportsRouter.get('/placements', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters.extend({ channel: z.enum(['all', 'sp', 'sb']).default('all') }).parse(req.query);
  res.json(await withDims(q.profileId, () => getPlacements(q.profileId, q.from, q.to, o)));
});

/** GET /api/reports/ads?…&category&adType&targeting&branding — Ads analysis */
reportsRouter.get('/ads', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  res.json(await withDims(q.profileId, () => getAds(q.profileId, q.from, q.to, adFilters.parse(req.query))));
});

/** GET /api/reports/negations?…&minClicks&acosMultiple&maxOrders&limit — search terms that spend without converting. */
reportsRouter.get('/negations', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters
    .extend({
      minClicks: num(20, 0, 100000),
      acosMultiple: num(2.5, 0, 100),
      maxOrders: num(3, 0, 100000),
      limit: num(1000, 1, 5000),
    })
    .parse(req.query);
  res.json(await withDims(q.profileId, () => getNegations(q.profileId, q.from, q.to, o, o)));
});

/** GET /api/reports/term-rules?…&grain=term|target&rules=<json>&limit — dynamic metric rules. */
reportsRouter.get('/term-rules', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters
    .extend({
      grain: z.enum(['term', 'target']).default('term'),
      rules: z.string().optional(),
      limit: num(1000, 1, 5000),
    })
    .parse(req.query);
  res.json(
    await withDims(q.profileId, () =>
      getTermRules(q.profileId, q.from, q.to, o.grain, parseRules(o.rules), o, o)
    )
  );
});

/** GET /api/reports/bid-actions?…&reduceAcosMultiple&reduceMinClicks&scaleAcosMultiple&scaleMinOrders&limit — target bid moves (range > 3 days). */
reportsRouter.get('/bid-actions', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters
    .extend({
      reduceAcosMultiple: num(1.5, 0, 100),
      reduceMinClicks: num(10, 0, 100000),
      scaleAcosMultiple: num(0.6, 0, 100),
      scaleMinOrders: num(2, 0, 100000),
      limit: num(1000, 1, 5000),
    })
    .parse(req.query);
  res.json(await withDims(q.profileId, () => getBidActions(q.profileId, q.from, q.to, o, o)));
});

/** GET /api/reports/hourly?…&channel&category&adType&targeting&branding — Hour-wise */
reportsRouter.get('/hourly', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = adFilters.extend({ channel: z.enum(['all', 'sp', 'sb', 'sd']).default('all') }).parse(req.query);
  res.json(await withDims(q.profileId, () => getHourly(q.profileId, q.from, q.to, o)));
});

/** GET /api/reports/states?profileId&from&to&source&category — "State Wise Data" */
reportsRouter.get('/states', async (req, res) => {
  const q = rangeQuerySchema.parse(req.query);
  const o = z
    .object({ source: z.enum(['all', 'seller', 'vendor']).default('all'), category: optText })
    .parse(req.query);
  res.json(await getStates(q.profileId, q.from, q.to, o));
});

/** GET / PUT /api/reports/brand-terms?profileId — terms that make a search term "Branded". */
reportsRouter.get('/brand-terms', async (req, res) => {
  const { profileId } = z.object({ profileId: profileIdSchema }).parse(req.query);
  res.json({ profileId, terms: await getBrandTerms(profileId) });
});
/** POST /api/reports/rebuild-dims?profileId — force a rebuild of campaign filters + search-term classes. */
reportsRouter.post('/rebuild-dims', async (req, res) => {
  const { profileId } = z.object({ profileId: profileIdSchema }).parse(req.query);
  markDimsStale(profileId);
  const t0 = Date.now();
  const campaigns = await rebuildCampaignDims(profileId);
  res.json({ profileId, campaigns, ms: Date.now() - t0, terms: await getBrandTerms(profileId) });
});
reportsRouter.put('/brand-terms', async (req, res) => {
  const { profileId } = z.object({ profileId: profileIdSchema }).parse(req.query);
  const { terms } = z.object({ terms: z.array(z.string().max(60)).max(50) }).parse(req.body);
  const saved = await setBrandTerms(profileId, terms);
  markDimsStale(profileId);
  await rebuildCampaignDims(profileId);
  res.json({ profileId, terms: saved });
});
