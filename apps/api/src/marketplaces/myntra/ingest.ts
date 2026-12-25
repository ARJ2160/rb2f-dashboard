import { MY_REPORT_LABEL, type MyReportType, type MyTargetType } from '@dash/shared/myntra';
import { and, eq, inArray } from 'drizzle-orm';

import { inferDateOrder, num, str, toISODate } from '#api/ingestion/clean';
import { byAdDate, storeDsrAds } from '#api/marketplaces/retail/dated-ads';
import { accumulateAd, exportPeriod } from '#api/marketplaces/retail/imports';
import { parseStyleMapper, parseCampaignMapper, styleSkuAliases } from '#api/marketplaces/retail/mappers';
import { hasMapperColumns, unknownReport } from '#api/marketplaces/retail/sheet-reader';
import { db, type Tx } from '#api/db/client';
import { toUtf8Csv } from '#api/ingestion/csv-encoding';
import { invalidateMyDims } from './reports/dims';
import { readMyntraWorkbook, type Sheet } from './sheet-reader';
import {
  myAdCampaign, myAdPlacement, myAdProduct, myAdSearchTerm, myAdTargeting,
  myCampaignMap, myDailyStyleSales, mySalesSummary, myStyleMap, myStyleSkuMap, myTopSearchTerms,
} from './schema';

/* Myntra ingestion. Dated sales, campaign and product ads replace by day.
   Undated reports replace by export window. Product Targeting + Keyword
   Targeting merge into my_ad_targeting. TODO: confirm column signatures. */

export interface MyIngestOpts { from?: string; to?: string }
export interface MyFileResult {
  filename: string; sheet?: string; status: 'stored' | 'skipped' | 'error';
  reportType?: MyReportType; from?: string; to?: string; rowsRead?: number; rowsStored?: number;
  message?: string; warnings?: string[];
}

const colOf = (s: Sheet, ...names: string[]) => { for (const n of names) { const i = s.headers.indexOf(n); if (i >= 0) return i; } return -1; };
const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
const has = (s: Sheet, ...names: string[]) => names.some((n) => s.headers.includes(n));

export function detectMyntra(s: Sheet): MyReportType {
  if (!s.headers.length) return 'unknown';
  const metric = has(s, 'spend', 'ad spend', 'impressions', 'clicks', 'ad sales');
  const campaign = has(s, 'campaign', 'campaign name');
  const style = has(s, 'style', 'style id');

  if (has(s, 'volume', 'searches') && has(s, 'search term', 'term') && !campaign && !has(s, 'spend', 'ad spend')) return 'my_top_search_terms';
  // The line-item export also contains Style ID and Article Type, like a style mapper.
  if (style && has(s, 'date', 'order date') && has(s, 'order line id') && has(s, 'final amount') && !campaign && !metric) return 'my_total_sales';
  if ((style || has(s, 'state')) && has(s, 'revenue', 'gmv', 'sales') && has(s, 'units', 'quantity') && !campaign && !metric) return 'my_total_sales';
  if (has(s, 'placement') && metric) return 'my_ad_placement';
  if (has(s, 'search term', 'customer search term') && metric) return 'my_ad_search_term';
  if (has(s, 'targeted product', 'target', 'targeting', 'target keyword') && metric) return 'my_ad_targeting';
  if (style && metric) return 'my_ad_product';
  if (campaign && metric) return 'my_ad_campaign';
  if (style && hasMapperColumns(s, 'style')) return 'my_style_mapper';
  if (campaign && hasMapperColumns(s, 'campaign')) return 'my_campaign_mapper';
  return 'unknown';
}

// ── Sales ──
type SalesRow = typeof myDailyStyleSales.$inferInsert;
export function parseTotalSales(s: Sheet, profileId: string) {
  const c = {
    date: colOf(s, 'date', 'order date'), style: colOf(s, 'style id', 'style'),
    state: colOf(s, 'state'), title: colOf(s, 'title', 'product'),
    rev: colOf(s, 'revenue', 'gmv', 'sales', 'final amount'), units: colOf(s, 'units', 'quantity'),
    line: colOf(s, 'order line id'), seller: colOf(s, 'seller sku'), article: colOf(s, 'category'),
  };
  // Some Excel exports round the order line ID, so it is not a unique key.
  const lineItems = c.line >= 0 && has(s, 'final amount');
  const order = inferDateOrder(s.rows.map((r) => cell(r, c.date)), s.fileName);
  const by = new Map<string, SalesRow>();
  let bad = 0;
  for (const r of s.rows) {
    const date = toISODate(cell(r, c.date), order);
    const styleId = str(cell(r, c.style));
    if (!date || !styleId || (lineItems && (!str(cell(r, c.line)) || !str(cell(r, c.rev))))) { bad++; continue; }
    const state = str(cell(r, c.state));
    const sellerSku = str(cell(r, c.seller));
    const key = JSON.stringify([date, styleId, state, sellerSku]);
    let row = by.get(key);
    if (!row) {
      row = { profileId, date, styleId, state, sellerSku, articleType: str(cell(r, c.article)),
        title: str(cell(r, c.title)), revenue: 0, units: 0 };
      by.set(key, row);
    }
    row.revenue = (row.revenue ?? 0) + num(cell(r, c.rev));
    row.units = (row.units ?? 0) + (lineItems && c.units < 0 ? 1 : num(cell(r, c.units)));
  }
  const records = [...by.values()];
  const dates = [...new Set(records.map((r) => r.date))].sort();
  const warnings = bad ? [`${bad} incomplete sales row(s) skipped.`] : [];
  if (lineItems && c.units < 0) warnings.push('Gross sales include all order statuses. Counted one unit per order line because no quantity column was provided.');
  return { records, dates, warnings };
}

// An export without a style or date cannot populate the daily style pivot.
// Keep the reported state and window so a weekly total never becomes one day's sales.
export function parseSalesSummary(s: Sheet, profileId: string, opts: MyIngestOpts) {
  const c = {
    date: colOf(s, 'date', 'order date'), style: colOf(s, 'style id', 'style'),
    state: colOf(s, 'state'), category: colOf(s, 'category'),
    rev: colOf(s, 'revenue', 'gmv', 'sales'), units: colOf(s, 'units', 'quantity'),
  };
  const order = inferDateOrder(s.rows.map(r => cell(r, c.date)), s.fileName);
  const period = c.date < 0 ? exportPeriod(s.fileName, opts) : null;
  const by = new Map<string, typeof mySalesSummary.$inferInsert>();
  for (const r of s.rows) {
    const day = toISODate(cell(r, c.date), order);
    const [periodFrom, periodTo] = period ?? [day, day];
    const state = str(cell(r, c.state));
    const styleId = str(cell(r, c.style));
    const category = str(cell(r, c.category));
    if (!periodFrom || !periodTo || (!state && !styleId) || /^(grand )?total$/i.test(state)) continue;
    const key = JSON.stringify([periodFrom, periodTo, state, styleId, category]);
    const row = by.get(key) ?? { profileId, periodFrom, periodTo, state, styleId, category, revenue: 0, units: 0 };
    row.revenue += num(cell(r, c.rev));
    row.units += num(cell(r, c.units));
    by.set(key, row);
  }
  return [...by.values()];
}

async function storeSalesSummary(profileId: string, rows: ReturnType<typeof parseSalesSummary>) {
  const starts = [...new Set(rows.map(r => r.periodFrom))].sort();
  const ends = [...new Set(rows.map(r => r.periodTo))].sort();
  // Rows either describe a single common window or a collection of individual days.
  await db.transaction(async tx => {
    await tx.delete(mySalesSummary).where(and(
      eq(mySalesSummary.profileId, profileId),
      inArray(mySalesSummary.periodFrom, starts),
      starts.length === 1 ? eq(mySalesSummary.periodTo, ends[0]!) : eq(mySalesSummary.periodFrom, mySalesSummary.periodTo)
    ));
    await chunked(rows, 1000, part => tx.insert(mySalesSummary).values(part));
  });
  return { from: starts[0]!, to: ends.at(-1)! };
}

// ── Ads ──
const adCols = (s: Sheet) => ({ impr: colOf(s, 'impressions'), clicks: colOf(s, 'clicks'), spend: colOf(s, 'spend', 'ad spend'), asales: colOf(s, 'ad sales', 'revenue', 'gmv', 'sales'), aunits: colOf(s, 'ad units', 'units', 'quantity') });
const adMetrics = (r: unknown[], c: ReturnType<typeof adCols>) => ({ impressions: num(cell(r, c.impr)), clicks: num(cell(r, c.clicks)), spend: num(cell(r, c.spend)), adSales: num(cell(r, c.asales)), adUnits: num(cell(r, c.aunits)) });
const campCols = (s: Sheet) => ({ cid: colOf(s, 'campaign id'), name: colOf(s, 'campaign', 'campaign name') });

export const parseCampaign = byAdDate(function (s: Sheet, profileId: string, from: string, to: string) {
  const a = adCols(s); const c = { ...campCols(s), status: colOf(s, 'status') };
  const by = new Map<string, typeof myAdCampaign.$inferInsert>(); let bad = 0;
  for (const r of s.rows) { const campaignName = str(cell(r, c.name)); const campaignId = str(cell(r, c.cid)) || str(cell(r, c.name)); if (!campaignName) { bad++; continue; } accumulateAd(by, JSON.stringify([campaignId, campaignName]), { profileId, periodFrom: from, periodTo: to, campaignId, campaignName, status: str(cell(r, c.status)), ...adMetrics(r, a) }); }
  return { records: [...by.values()], warnings: bad ? [`${bad} campaign row(s) skipped.`] : [] };
});
export const parseProduct = byAdDate(function (s: Sheet, profileId: string, from: string, to: string) {
  const a = adCols(s); const c = { ...campCols(s), style: colOf(s, 'style id', 'style'), title: colOf(s, 'title', 'product') };
  const by = new Map<string, typeof myAdProduct.$inferInsert>(); let bad = 0;
  for (const r of s.rows) { const styleId = str(cell(r, c.style)); const campaignId = str(cell(r, c.cid)) || str(cell(r, c.name)); if (!styleId) { bad++; continue; } accumulateAd(by, JSON.stringify([campaignId, styleId]), { profileId, periodFrom: from, periodTo: to, campaignId, campaignName: str(cell(r, c.name)), styleId, title: str(cell(r, c.title)), ...adMetrics(r, a) }); }
  return { records: [...by.values()], warnings: bad ? [`${bad} product row(s) skipped.`] : [] };
});
export function parsePlacement(s: Sheet, profileId: string, from: string, to: string) {
  const a = adCols(s); const c = { ...campCols(s), placement: colOf(s, 'placement') };
  const by = new Map<string, typeof myAdPlacement.$inferInsert>(); let bad = 0;
  for (const r of s.rows) { const placement = str(cell(r, c.placement)); const campaignId = str(cell(r, c.cid)) || str(cell(r, c.name)); if (!placement) { bad++; continue; } accumulateAd(by, JSON.stringify([campaignId, placement]), { profileId, periodFrom: from, periodTo: to, campaignId, campaignName: str(cell(r, c.name)), placement, ...adMetrics(r, a) }); }
  return { records: [...by.values()], warnings: bad ? [`${bad} placement row(s) skipped.`] : [] };
}
export function parseSearchTerm(s: Sheet, profileId: string, from: string, to: string) {
  const a = adCols(s); const c = { ...campCols(s), term: colOf(s, 'search term', 'customer search term'), match: colOf(s, 'match type') };
  const by = new Map<string, typeof myAdSearchTerm.$inferInsert>(); let bad = 0;
  for (const r of s.rows) { const searchTerm = str(cell(r, c.term)).toLowerCase(); const campaignId = str(cell(r, c.cid)) || str(cell(r, c.name)); const matchType = str(cell(r, c.match)).toLowerCase(); if (!searchTerm) { bad++; continue; } accumulateAd(by, JSON.stringify([campaignId, searchTerm, matchType]), { profileId, periodFrom: from, periodTo: to, campaignId, campaignName: str(cell(r, c.name)), searchTerm, matchType, ...adMetrics(r, a) }); }
  return { records: [...by.values()], warnings: bad ? [`${bad} search-term row(s) skipped.`] : [] };
}
export function parseTargeting(s: Sheet, profileId: string, from: string, to: string) {
  const a = adCols(s);
  const c = { ...campCols(s), ttype: colOf(s, 'target type'), target: colOf(s, 'targeted product', 'target keyword', 'target', 'targeting') };
  const by = new Map<string, typeof myAdTargeting.$inferInsert>(); let bad = 0;
  const hasProdCol = s.headers.includes('targeted product');
  for (const r of s.rows) {
    const target = str(cell(r, c.target)); const campaignId = str(cell(r, c.cid)) || str(cell(r, c.name));
    if (!target) { bad++; continue; }
    let targetType = str(cell(r, c.ttype)).toLowerCase();
    if (targetType !== 'product' && targetType !== 'keyword') targetType = hasProdCol || /^b0|^\d{6,}/i.test(target) ? 'product' : 'keyword';
    accumulateAd(by, JSON.stringify([campaignId, targetType, target]), { profileId, periodFrom: from, periodTo: to, campaignId, campaignName: str(cell(r, c.name)), targetType: targetType as MyTargetType, target, ...adMetrics(r, a) });
  }
  return { records: [...by.values()], warnings: bad ? [`${bad} targeting row(s) skipped.`] : [] };
}
export function parseTopSearchTerms(s: Sheet, profileId: string, from: string, to: string) {
  const c = { term: colOf(s, 'search term', 'term'), vol: colOf(s, 'volume', 'searches'), impr: colOf(s, 'impressions'), clicks: colOf(s, 'clicks'), rank: colOf(s, 'rank') };
  const by = new Map<string, typeof myTopSearchTerms.$inferInsert>(); let bad = 0;
  for (const r of s.rows) { const term = str(cell(r, c.term)).toLowerCase(); if (!term || by.has(term)) { if (!term) bad++; continue; } by.set(term, { profileId, periodFrom: from, periodTo: to, term, volume: num(cell(r, c.vol)), yourImpressions: num(cell(r, c.impr)), yourClicks: num(cell(r, c.clicks)), rank: c.rank >= 0 ? num(cell(r, c.rank)) : null }); }
  return { records: [...by.values()], warnings: bad ? [`${bad} top-term row(s) skipped.`] : [] };
}

// ── Mappers ──
export { parseStyleMapper, parseCampaignMapper };

// ── Store ──
async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) { for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size)); }
async function storeSales(profileId: string, dates: string[], rows: SalesRow[]) {
  await db.transaction(async (tx: Tx) => { await tx.delete(myDailyStyleSales).where(and(eq(myDailyStyleSales.profileId, profileId), inArray(myDailyStyleSales.date, dates))); await chunked(rows, 1000, (p) => tx.insert(myDailyStyleSales).values(p)); });
  return rows.length;
}
type PeriodTable = typeof myAdPlacement | typeof myAdSearchTerm | typeof myAdTargeting | typeof myTopSearchTerms;
async function storePeriod<T>(table: PeriodTable, profileId: string, from: string, to: string, rows: T[]) {
  await db.transaction(async (tx: Tx) => {
    await tx.delete(table).where(and(eq(table.profileId, profileId), eq(table.periodFrom, from), eq(table.periodTo, to)));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await chunked(rows, 1000, (p) => tx.insert(table).values(p as any));
  });
  return rows.length;
}
async function replaceStyleMap(profileId: string, sheet: Sheet, rows: ReturnType<typeof parseStyleMapper>['records']) {
  const aliases = styleSkuAliases(sheet, profileId);
  await db.transaction(async (tx: Tx) => {
    await tx.delete(myStyleMap).where(eq(myStyleMap.profileId, profileId));
    await tx.delete(myStyleSkuMap).where(eq(myStyleSkuMap.profileId, profileId));
    await chunked(rows, 1000, (p) => tx.insert(myStyleMap).values(p));
    await chunked(aliases, 1000, (p) => tx.insert(myStyleSkuMap).values(p));
  });
  return rows.length;
}
async function replaceCampaignMap(profileId: string, rows: ReturnType<typeof parseCampaignMapper>['records']) {
  await db.transaction(async (tx: Tx) => {
    await tx.delete(myCampaignMap).where(eq(myCampaignMap.profileId, profileId));
    await chunked(rows, 1000, (p) => tx.insert(myCampaignMap).values(p));
  });
  return rows.length;
}

export async function ingestMyntraFile(profileId: string, filename: string, raw: Buffer, opts: MyIngestOpts = {}): Promise<MyFileResult[]> {
  let sheets: Sheet[];
  try { sheets = readMyntraWorkbook(toUtf8Csv(raw), filename); }
  catch (err) { return [{ filename, status: 'error', message: `Could not read file: ${(err as Error).message}` }]; }
  const results: MyFileResult[] = [];
  for (const s of sheets) {
    const type = detectMyntra(s);
    const base: Omit<MyFileResult, 'status'> = { filename, sheet: s.sheetName, reportType: type, rowsRead: s.rows.length };
    if (type === 'unknown') { results.push({ ...base, status: 'skipped', message: unknownReport(s, 'Myntra') }); continue; }
    try {
      if (type === 'my_total_sales' && (!has(s, 'date', 'order date') || !has(s, 'style id', 'style'))) {
        const records = parseSalesSummary(s, profileId, opts);
        if (records.length) {
          const dates = await storeSalesSummary(profileId, records);
          results.push({ ...base, ...dates, status: 'stored', rowsStored: records.length });
        } else results.push({ ...base, status: 'skipped', message: 'No valid state or style totals in this period.' });
      } else if (type === 'my_total_sales') {
        const p = parseTotalSales(s, profileId);
        const stored = p.records.length ? await storeSales(profileId, p.dates, p.records) : 0;
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, ...(p.dates.length ? { from: p.dates[0]!, to: p.dates[p.dates.length - 1]! } : {}), ...(p.warnings.length ? { warnings: p.warnings } : {}) });
      } else if (type === 'my_style_mapper') {
        const p = parseStyleMapper(s, profileId); const stored = p.records.length ? await replaceStyleMap(profileId, s, p.records) : 0;
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, ...(p.warnings.length ? { warnings: p.warnings } : {}) });
      } else if (type === 'my_campaign_mapper') {
        const p = parseCampaignMapper(s, profileId); const stored = p.records.length ? await replaceCampaignMap(profileId, p.records) : 0;
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, ...(p.warnings.length ? { warnings: p.warnings } : {}) });
      } else if (type === 'my_ad_campaign' || type === 'my_ad_product') {
        const saved = type === 'my_ad_campaign'
          ? await storeDsrAds(myAdCampaign, s, profileId, opts, parseCampaign, (tx, rows) => tx.insert(myAdCampaign).values(rows))
          : await storeDsrAds(myAdProduct, s, profileId, opts, parseProduct, (tx, rows) => tx.insert(myAdProduct).values(rows));
        results.push({ ...base, ...saved, status: saved.rowsStored ? 'stored' : 'skipped' });
      } else {
        const [from, to] = exportPeriod(filename, opts);
        let stored = 0;
        let warnings: string[] = [];
        if (type === 'my_ad_placement') { const p = parsePlacement(s, profileId, from, to); warnings = p.warnings; stored = p.records.length ? await storePeriod(myAdPlacement, profileId, from, to, p.records) : 0; }
        else if (type === 'my_ad_search_term') { const p = parseSearchTerm(s, profileId, from, to); warnings = p.warnings; stored = p.records.length ? await storePeriod(myAdSearchTerm, profileId, from, to, p.records) : 0; }
        else if (type === 'my_ad_targeting') { const p = parseTargeting(s, profileId, from, to); warnings = p.warnings; stored = p.records.length ? await storePeriod(myAdTargeting, profileId, from, to, p.records) : 0; }
        else { const p = parseTopSearchTerms(s, profileId, from, to); warnings = p.warnings; stored = p.records.length ? await storePeriod(myTopSearchTerms, profileId, from, to, p.records) : 0; }
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, from, to, ...(warnings.length ? { warnings } : {}) });
      }
    } catch (err) { results.push({ ...base, status: 'error', message: (err as Error).message }); }
  }
  if (results.some((r) => r.status === 'stored')) invalidateMyDims(profileId);
  return results;
}

export { MY_REPORT_LABEL };
