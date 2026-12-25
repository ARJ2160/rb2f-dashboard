import { normKey } from '@dash/shared/blinkit';
import { ZP_REPORT_LABEL, type ZpChannel, type ZpReportType } from '@dash/shared/zepto';
import { fileDateRange, str } from '#api/ingestion/clean';
import { toUtf8Csv } from '#api/ingestion/csv-encoding';
import { adDateReader } from './ad-dates';
import { invalidateZpDims } from './reports/dims';
import { readZeptoWorkbook, type Sheet } from './sheet-reader';
import { zpAdCampaign, zpAdCity, zpAdKeyword, zpAdProduct } from './schema';
import {
  detectZepto,
  parseSales,
  parseInventory,
  parseCityAds,
  parseCampaign,
  parseKeyword,
  parseProduct,
  parseSkuMapper,
  parseCampaignMapper,
  channelFromName,
  channelFromCampaignType,
  colOf,
  cell,
  type CampRow,
  type CityAdRow,
  type KwRow,
  type ProdRow,
  type RowDate,
} from './parsers';
import {
  storeSales,
  storeInventory,
  storeAdRows,
  storeSkuMap,
  storeCampaignMap,
  refreshZeptoSkuNames,
} from './store';

export {
  detectZepto,
  parseSales,
  parseInventory,
  parseCityAds,
  parseCampaign,
  parseKeyword,
  parseProduct,
  parseSkuMapper,
  parseCampaignMapper,
  type RowDate,
} from './parsers';
export { refreshZeptoSkuNames } from './store';

/* Zepto ingestion: one file → each sheet detected by its COLUMNS → parsed →
   stored. Sales / inventory are dated (replace-by-date / -snapshot); the ad
   reports use row dates when available, otherwise the export window per
   channel (replace-by-period). Used by the GCS sync (`<brand>/zepto/…`).

   Channel (SP/SB/SD) is not a column — it comes from the file / report-type
   name, with the campaign report's CampaignType as a fallback. */

export interface ZpIngestOpts {
  /** Export window for dateless ad / inventory reports (GCS filename range, else the upload range). */
  from?: string;
  to?: string;
  /** Explicit channel for an ad report when the file name doesn't carry one. */
  channel?: ZpChannel;
  /** A GCS sync resolves names once after all of the brand's files have been read. */
  deferSkuResolution?: boolean;
}

export interface ZpFileResult {
  filename: string;
  sheet?: string;
  status: 'stored' | 'skipped' | 'error';
  reportType?: ZpReportType;
  channel?: ZpChannel;
  from?: string;
  to?: string;
  rowsRead?: number;
  rowsStored?: number;
  message?: string;
  warnings?: string[];
}

// ── One file ─────────────────────────────────────────────────────────

const todayISO = () => new Date().toISOString().slice(0, 10);

/**
 * Export window for a dateless report: GCS filename range → opts range → null.
 * Returns null when no real date range is available, instead of guessing
 * today's date (which silently mis-dates the data), so the caller can skip the
 * file with a clear message. `fileDateRange` already rejects impossible dates.
 */
function windowFor(fileName: string, opts: ZpIngestOpts): [string, string] | null {
  const fromName = fileDateRange(fileName);
  if (fromName) return fromName;
  if (opts.from && opts.to) return [opts.from, opts.to];
  return null;
}

export async function ingestZeptoFile(
  profileId: string,
  filename: string,
  raw: Buffer,
  opts: ZpIngestOpts = {}
): Promise<ZpFileResult[]> {
  let sheets: Sheet[];
  try {
    sheets = readZeptoWorkbook(toUtf8Csv(raw), filename);
  } catch (err) {
    return [{ filename, status: 'error', message: `Could not read file: ${(err as Error).message}` }];
  }
  const results: ZpFileResult[] = [];
  for (const s of sheets) {
    const type = detectZepto(s);
    const base: Omit<ZpFileResult, 'status'> = {
      filename,
      sheet: s.sheetName,
      reportType: type,
      rowsRead: s.rows.length,
    };
    if (type === 'unknown') {
      const source = /\.csv$/i.test(filename) ? 'CSV' : `Sheet "${s.sheetName}"`;
      const message = /\bsku mapper\b/.test(normKey(filename))
        ? `${source} needs Category and a SKU ID, SKU Code, SKU Name, SKU or ProductName column for a Zepto SKU mapper.`
        : `${source} has no recognised Zepto report headers. Check the report type and column names.`;
      results.push({ ...base, status: 'skipped', message });
      continue;
    }
    try {
      if (type === 'zp_sales') {
        const p = parseSales(s, profileId);
        const stored = p.records.length ? await storeSales(profileId, p.dates, p.records) : 0;
        results.push({
          ...base,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          ...(p.dates.length ? { from: p.dates[0]!, to: p.dates[p.dates.length - 1]! } : {}),
          ...(p.warnings.length ? { warnings: p.warnings } : {}),
        });
      } else if (type === 'zp_inventory') {
        // A stock snapshot is point-in-time: fall back to today when the file carries no range.
        const snapshot = opts.to ?? windowFor(filename, opts)?.[0] ?? todayISO();
        const p = parseInventory(s, profileId, snapshot);
        const stored = p.records.length ? await storeInventory(profileId, snapshot, p.records) : 0;
        results.push({
          ...base,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          from: snapshot,
          to: snapshot,
          ...(p.warnings.length ? { warnings: p.warnings } : {}),
        });
      } else if (type === 'zp_sku_mapper') {
        const p = parseSkuMapper(s, profileId);
        const stored = await storeSkuMap(profileId, p);
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, ...(p.warnings.length ? { warnings: p.warnings } : {}) });
      } else if (type === 'zp_campaign_mapper') {
        const p = parseCampaignMapper(s, profileId);
        const stored = p.records.length ? await storeCampaignMap(profileId, p.records) : 0;
        results.push({ ...base, status: stored ? 'stored' : 'skipped', rowsStored: stored, ...(p.warnings.length ? { warnings: p.warnings } : {}) });
      } else {
        // Ad reports — need a channel, and either per-row dates (a `Date` column) or a period.
        const win = windowFor(filename, opts);
        const dateCol = colOf(s, 'date');
        if (!win && dateCol < 0) {
          results.push({
            ...base,
            status: 'error',
            message:
              'Could not read a valid reporting period from the file name — expected "…_YYYYMMDD_YYYYMMDD" with real dates. Rename the file with its correct date range (or re-upload it through the website, which validates dates) and sync again.',
          });
          continue;
        }
        const [from, to] = win ?? ['', ''];
        // A dated export is stored per day (period_from = period_to = that day); the upload
        // range only helps read ambiguous dates. Without a Date column the file is a period total.
        let dateOf: RowDate;
        if (dateCol >= 0) {
          const read = adDateReader(
            s.rows.map((r) => cell(r, dateCol)),
            win
          );
          dateOf = (r) => read(cell(r, dateCol));
        }
        const warnings: string[] = [];
        let channel = opts.channel ?? channelFromName(filename, s.sheetName);
        if (!channel && type === 'zp_campaign') {
          const ci = colOf(s, 'campaigntype');
          for (const r of s.rows) {
            const ch = channelFromCampaignType(str(cell(r, ci)));
            if (ch) {
              channel = ch;
              break;
            }
          }
        }
        if (!channel && type === 'zp_city') {
          results.push({ ...base, status: 'error', message: 'Select SP City Ads or SB City Ads, or include the channel in the file path.' });
          continue;
        }
        if (!channel) {
          channel = 'sp';
          warnings.push(`Channel (SP/SB/SD) not found in the file name — defaulted to SP. Name the file with its channel or pass it explicitly.`);
        }
        const p =
          type === 'zp_campaign'
            ? parseCampaign(s, profileId, channel, from, to, dateOf)
            : type === 'zp_keyword'
              ? parseKeyword(s, profileId, channel, from, to, dateOf)
              : type === 'zp_city'
                ? parseCityAds(s, profileId, channel, from, to, dateOf)
                : parseProduct(s, profileId, channel, from, to, dateOf);
        warnings.push(...p.warnings);
        const dates = dateOf ? [...new Set(p.records.map((r) => r.periodFrom))].sort() : [];
        if (dates.length && win) {
          const outside = dates.filter((d) => d < win[0] || d > win[1]);
          if (outside.length)
            warnings.push(
              `${outside.length} day(s) in the file (${outside[0]}…) fall outside the upload range ${win[0]} → ${win[1]}; they are stored by the file's own dates.`
            );
        }
        let stored = 0;
        if (p.records.length) {
          const args = [profileId, channel, from, to, dates] as const;
          if (type === 'zp_campaign')
            stored = await storeAdRows(zpAdCampaign, ...args, p.records as CampRow[], (tx, rows) => tx.insert(zpAdCampaign).values(rows));
          else if (type === 'zp_keyword')
            stored = await storeAdRows(zpAdKeyword, ...args, p.records as KwRow[], (tx, rows) => tx.insert(zpAdKeyword).values(rows));
          else if (type === 'zp_city')
            stored = await storeAdRows(zpAdCity, ...args, p.records as CityAdRow[], (tx, rows) => tx.insert(zpAdCity).values(rows));
          else
            stored = await storeAdRows(zpAdProduct, ...args, p.records as ProdRow[], (tx, rows) => tx.insert(zpAdProduct).values(rows));
        }
        results.push({
          ...base,
          channel,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          from: dates[0] ?? from,
          to: dates[dates.length - 1] ?? to,
          ...(warnings.length ? { warnings } : {}),
        });
      }
    } catch (err) {
      results.push({ ...base, status: 'error', message: (err as Error).message });
    }
  }
  const stored = results.filter((r) => r.status === 'stored');
  if (stored.length) invalidateZpDims(profileId);
  if (
    !opts.deferSkuResolution &&
    stored.some((r) =>
      r.reportType === 'zp_sku_mapper' || r.reportType === 'zp_sales' ||
      r.reportType === 'zp_inventory' || r.reportType === 'zp_product'
    )
  ) {
    await refreshZeptoSkuNames(profileId);
  }
  return results;
}

export { ZP_REPORT_LABEL };
