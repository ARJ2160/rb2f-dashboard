import {
  daysInRange,
  isIsoDate,
  retailColumns,
  retailReports,
  type RetailMarket,
  type RetailPeriod,
  type RetailPerformance,
  type SummaryCompareResponse,
  type SummaryResponse,
} from '@dash/shared';
import { Router } from 'express';
import { z } from 'zod';
import { profileIdSchema, rangeQuerySchema } from '#api/lib/params';
import { changePct, periodLabel, summaryPeriods } from '#api/lib/periods';
import { breakdown } from './ads';
import { coverage, performance } from './performance';

const text = z.string().trim().max(300).optional();
const filters = z.object({ profileId: profileIdSchema, category: text });
const period = (p: RetailPeriod) => ({
  from: p.from,
  to: p.to,
  days: daysInRange(p.from, p.to),
  label: periodLabel(p.from, p.to),
});
function windowInfo(p: RetailPeriod, short: string, data: RetailPerformance) {
  const info = period(p);
  return {
    ...info,
    short,
    missingSalesDays: info.days - data.salesDays,
    missingAdDays: info.days - data.adDays,
  };
}
function comparisonNotes(market: RetailMarket, reports: RetailPerformance[]) {
  const notes = new Set(reports.flatMap((r) => r.notes));
  if (market !== 'meesho')
    notes.add(
      'Only complete ad exports within each period count. A dash means no matching data or an undefined ratio.'
    );
  return [...notes];
}

export function retailRouter(market: RetailMarket) {
  const router = Router();
  router.get('/coverage', async (req, res) => {
    res.json(await coverage(market, filters.parse(req.query).profileId));
  });
  router.get('/performance', async (req, res) => {
    res.json(
      await performance(market, { ...rangeQuerySchema.parse(req.query), ...filters.parse(req.query) })
    );
  });
  router.get('/overview', async (req, res) => {
    const {
      profileId,
      category,
      asOf: chosen,
    } = filters.extend({ asOf: z.string().refine(isIsoDate).optional() }).parse(req.query);
    const meta = await coverage(market, profileId);
    const asOf = chosen || meta.latest;
    const result: SummaryResponse = {
      profileId,
      asOf,
      autoAsOf: meta.latest,
      category: category || null,
      categories: meta.categories,
      latest: {
        sales: [meta.sales?.to, meta.summaries[0]?.to].sort().filter(Boolean).at(-1) ?? null,
        ads: meta.periods[0]?.to ?? null,
      },
      periods: null,
      rows: [],
      notes: [],
    };
    if (asOf) {
      const p = summaryPeriods(asOf);
      const requests = new Map<string, Promise<RetailPerformance>>();
      const load = (range: RetailPeriod) => {
        const key = range.from + range.to;
        const request = requests.get(key) ?? performance(market, { profileId, category, ...range });
        requests.set(key, request);
        return request;
      };
      const [m, b, w, v] = await Promise.all([load(p.mtd), load(p.pmtd), load(p.l7d), load(p.p7d)]);
      const reports = [m, b, w, v];
      result.periods = {
        mtd: windowInfo(p.mtd, 'MTD', m),
        pmtd: windowInfo(p.pmtd, 'PMTD', b),
        l7d: windowInfo(p.l7d, 'L7D', w),
        p7d: windowInfo(p.p7d, 'P7D', v),
      };
      result.rows = retailColumns(market, market !== 'meesho' || reports.some((r) => r.adDays)).map((col) => {
        const k = col.key;
        const mtd = m.total[k] ?? null,
          pmtd = b.total[k] ?? null,
          l7d = w.total[k] ?? null,
          p7d = v.total[k] ?? null;
        return { ...col, mtd, pmtd, l7d, p7d, mom: changePct(mtd, pmtd), wow: changePct(l7d, p7d) };
      });
      result.notes = comparisonNotes(market, reports);
    }
    res.json(result);
  });
  router.get('/compare', async (req, res) => {
    const { profileId, category } = filters.parse(req.query);
    const load = (from: unknown, to: unknown) => ({
      ...rangeQuerySchema.parse({ profileId, from, to }),
      category,
    });
    const a = load(req.query.aFrom, req.query.aTo),
      b = load(req.query.bFrom, req.query.bTo);
    const [current, previous] = await Promise.all([performance(market, a), performance(market, b)]);
    const result: SummaryCompareResponse = {
      profileId,
      category: category || null,
      a: period(a),
      b: period(b),
      rows: retailColumns(market, market !== 'meesho' || !!(current.adDays || previous.adDays)).map((col) => {
        const va = current.total[col.key] ?? null,
          vb = previous.total[col.key] ?? null;
        return { ...col, a: va, b: vb, change: changePct(va, vb) };
      }),
      notes: comparisonNotes(market, [current, previous]),
    };
    res.json(result);
  });
  if (market !== 'meesho') {
    for (const view of ['placements', 'search'] as const) {
      if (!retailReports[market][view]) continue;
      router.get('/' + view, async (req, res) => {
        const options = filters
          .extend({
            campaign: text,
            term: text,
            sort: z.enum(['spend', 'adSales', 'adUnits', 'impressions', 'clicks']).default('spend'),
            page: z.coerce.number().int().min(1).max(100000).default(1),
          })
          .parse(req.query);
        const data = await breakdown(market, view, { ...rangeQuerySchema.parse(req.query), ...options });
        const { prevFrom, prevTo } = req.query;
        // Rank may change between periods. Compare by term, not page offset.
        const prev =
          prevFrom || prevTo
            ? await breakdown(
                market,
                view,
                {
                  ...options,
                  ...rangeQuerySchema.parse({ profileId: options.profileId, from: prevFrom, to: prevTo }),
                },
                new Set(data.rows.map((row) => row.name))
              )
            : null;
        res.json({ data, prev });
      });
    }
  }
  return router;
}
