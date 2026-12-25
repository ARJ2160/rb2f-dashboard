import { randomUUID } from 'node:crypto';

import { OPS_FILE_TYPES, REPORT_TYPES, type FileUploadResult } from '@dash/shared';

import { db } from '#api/db/client';
import { uploads } from '#api/db/schema';
import { log as logger } from '#api/lib/logger';
import { datesFromFilename } from '#api/lib/dates';
import { detectAdChannel, detectReportType } from './detect-report';
import { detectOpsFile } from '#api/ops/detect';
import { ingestScFile } from '#api/ops/sc/ingest';

const PREVIEW_ROWS = 30;
import { parseAsinMapper } from './parsers/asin-mapper';
import { parseBusinessReport } from './parsers/business-report';
import { parseCampaignReport } from './parsers/campaign';
import type { ParseContext, ParseResult } from './parsers/types';
import { parseVendorCentral } from './parsers/vendor-central';
import type { SheetData } from './sheet-reader';
import { parseAmazonWorkbook } from '#api/lib/parse-pool';
import {
  storeAds,
  storeAsinAds,
  storeCampaignAttrs,
  storeHourly,
  storeAsinMapper,
  storeCampaignMapper,
  storeAsinGv,
  storeKeywordSov,
  storePiCitySales,
  storePlacements,
  storeSales,
  storeSbAttributed,
  storeSearchQueryPerformance,
  storeSearchRank,
  storeSearchTerms,
  storeStateSales,
} from './store';
import { parseAdvertisedProduct } from './parsers/advertised-product';
import { parseAsinGv } from './parsers/asin-gv';
import { parseKeywordSov } from './parsers/keyword-sov';
import { parseSbAttributed } from './parsers/sb-attributed';
import { parseCampaignMapper } from './parsers/campaign-mapper';
import { parseOrderReport } from './parsers/order-report';
import { parsePiCitySales } from './parsers/pi-city-sales';
import { parseSearchRank } from './parsers/search-rank';
import { parsePlacements } from './parsers/placement';
import { parseSearchQueryPerformance } from './parsers/search-query-performance';
import { parseSearchTerms } from './parsers/search-term';

/**
 * Upload pipeline:  file → sheets → detect report type → parse → store by date.
 *
 * A workbook can hold one report (the normal Seller Central export) or many
 * (a combined workbook with one tab per report); every sheet is handled
 * independently, so one bad tab never blocks the rest of the batch.
 */
export async function ingestFile(
  profileId: string,
  filename: string,
  buffer: Buffer
): Promise<FileUploadResult[]> {
  let sheets: SheetData[];
  try {
    // Cheap preview first; only parse every row if some sheet is a report we ingest.
    const preview = await parseAmazonWorkbook(buffer, { maxRows: PREVIEW_ROWS });
    const needsFull = preview.some((s) => {
      // Inventory / PO / Shipment (ops) files are detected by their own column
      // signatures, not the ads report registry — count them so the ledger is
      // read in full, not just the preview rows.
      if (detectOpsFile(s.headers, s.preamble)) return true;
      const d = detectReportType(s.headers, s.sheetName, filename);
      return d != null && REPORT_TYPES[d.reportType].inScope;
    });
    sheets = needsFull ? await parseAmazonWorkbook(buffer) : preview;
  } catch (err) {
    const r: FileUploadResult = {
      filename,
      status: 'error',
      message: `Could not read file: ${(err as Error).message}`,
    };
    await log(profileId, r);
    return [r];
  }
  if (sheets.length === 0) {
    const r: FileUploadResult = { filename, status: 'skipped', message: 'File contains no data.' };
    await log(profileId, r);
    return [r];
  }

  const multi = sheets.length > 1;
  const results: FileUploadResult[] = [];
  for (const sheet of sheets) {
    const label = multi ? `${filename} › ${sheet.sheetName.trim()}` : filename;
    const uploadId = randomUUID();
    let result: FileUploadResult;
    try {
      result = await ingestSheet(profileId, filename, label, sheet, uploadId);
    } catch (err) {
      result = { filename: label, status: 'error', message: `Failed to store: ${(err as Error).message}` };
    }
    await log(profileId, result, multi ? sheet.sheetName : null, uploadId);
    results.push(result);
  }
  return results;
}

async function ingestSheet(
  profileId: string,
  filename: string,
  label: string,
  sheet: SheetData,
  uploadId: string
): Promise<FileUploadResult> {
  // Inventory / PO / Shipment exports are recognised by their own column
  // signatures and stored under this profile's inventory module. They take
  // priority over the ads detector so a loose match (e.g. FBA Inventory vs the
  // ASIN mapper) can't misroute them. Vendor Central *sales* stays with the ads
  // pipeline (DSR/DUR), so it is excluded here.
  const ops = detectOpsFile(sheet.headers, sheet.preamble);
  if (ops && ops.fileType !== 'vc_sales') return ingestOpsSheet(profileId, filename, label, sheet);

  const detected = detectReportType(sheet.headers, sheet.sheetName, filename);
  if (!detected) {
    return {
      filename: label,
      status: 'skipped',
      ...(sheet.partial ? {} : { rowsRead: sheet.rows.length }),
      message: 'Could not recognise this report from its columns or name.',
    };
  }
  const { reportType, detectedBy } = detected;
  const base: Omit<FileUploadResult, 'status'> = {
    filename: label,
    reportType,
    detectedBy,
    ...(sheet.partial ? {} : { rowsRead: sheet.rows.length }),
  };

  if (!REPORT_TYPES[reportType].inScope) {
    return {
      ...base,
      status: 'skipped',
      message: `${REPORT_TYPES[reportType].label} is recognised but not used yet — DSR/DUR don't need it. Nothing was stored from this file.`,
    };
  }
  if (sheet.rows.length === 0)
    return { ...base, status: 'skipped', message: 'Sheet has a header but no rows.' };

  const ctx: ParseContext = {
    nameDates: datesFromFilename(sheet.sheetName) ?? datesFromFilename(filename),
    preamble: sheet.preamble,
  };
  const finish = (parsed: ParseResult<object>, write: () => Promise<void>) => finalize(base, parsed, write);

  switch (reportType) {
    case 'business_report': {
      const parsed = parseBusinessReport(sheet.headers, sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeSales(tx, profileId, uploadId, 'seller', parsed.records))
      );
    }
    case 'vendor_central': {
      const parsed = parseVendorCentral(sheet.headers, sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction(async (tx) => {
          await storeSales(tx, profileId, uploadId, 'vendor', parsed.records);
          if (parsed.states.length) await storeStateSales(tx, profileId, uploadId, 'vendor', parsed.states);
        })
      );
    }
    case 'sp_campaign':
    case 'sb_campaign':
    case 'sd_campaign': {
      const channel = reportType.slice(0, 2) as 'sp' | 'sb' | 'sd';
      const parsed = parseCampaignReport(channel, sheet.headers, sheet.rows, ctx);
      const headerChannel = detectAdChannel(sheet.headers);
      if (headerChannel && headerChannel !== channel) {
        parsed.warnings.push(
          `Columns look like ${headerChannel.toUpperCase()} but the name says ${channel.toUpperCase()}.`
        );
      }
      return finish(parsed, () =>
        db.transaction(async (tx) => {
          await storeAds(tx, profileId, uploadId, channel, parsed.records);
          if (parsed.hourly.length) await storeHourly(tx, profileId, uploadId, channel, parsed.hourly);
          await storeCampaignAttrs(tx, profileId, parsed.attrs);
        })
      );
    }
    case 'sp_advertised_product':
    case 'sd_advertised_product': {
      const channel = reportType === 'sp_advertised_product' ? 'sp' : 'sd';
      const parsed = parseAdvertisedProduct(channel, sheet.headers, sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction(async (tx) => {
          await storeAsinAds(tx, profileId, uploadId, channel, parsed.records);
          await storeCampaignAttrs(tx, profileId, parsed.attrs);
        })
      );
    }
    case 'sb_attributed_purchase': {
      const parsed = parseSbAttributed(sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeSbAttributed(tx, profileId, uploadId, parsed.records))
      );
    }
    case 'sp_search_term':
    case 'sb_search_term':
    case 'sd_targeting': {
      const channel = reportType === 'sp_search_term' ? 'sp' : reportType === 'sb_search_term' ? 'sb' : 'sd';
      const parsed = parseSearchTerms(channel, sheet.headers, sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeSearchTerms(tx, profileId, uploadId, channel, parsed.records))
      );
    }
    case 'sp_placement':
    case 'sb_placement': {
      const channel = reportType === 'sp_placement' ? 'sp' : 'sb';
      const parsed = parsePlacements(channel, sheet.headers, sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storePlacements(tx, profileId, uploadId, channel, parsed.records))
      );
    }
    case 'order_report': {
      const parsed = parseOrderReport(sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeStateSales(tx, profileId, uploadId, 'seller', parsed.records))
      );
    }
    case 'pi_city_sales': {
      const parsed = parsePiCitySales(sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storePiCitySales(tx, profileId, uploadId, parsed.records))
      );
    }
    case 'search_rank': {
      const parsed = parseSearchRank(sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeSearchRank(tx, profileId, uploadId, parsed.records))
      );
    }
    case 'asin_gv': {
      const parsed = parseAsinGv(sheet.rows, ctx);
      return finish(parsed, () =>
        db.transaction((tx) => storeAsinGv(tx, profileId, uploadId, parsed.records))
      );
    }
    case 'keyword_sov': {
      const parsed = parseKeywordSov(sheet.rows, ctx, [sheet.sheetName, filename]);
      return finish(parsed, () =>
        db.transaction((tx) => storeKeywordSov(tx, profileId, uploadId, parsed.records))
      );
    }
    case 'search_query_performance': {
      const parsed = parseSearchQueryPerformance(sheet.headers, sheet.rows, ctx, [sheet.sheetName, filename]);
      const period = parsed.period;
      const res = await finish(parsed, () =>
        db.transaction((tx) => storeSearchQueryPerformance(tx, profileId, uploadId, period!, parsed.records))
      );
      return period && res.status === 'stored' ? { ...res, from: period.from, to: period.to } : res;
    }
    case 'campaign_mapper': {
      const parsed = parseCampaignMapper(sheet.rows);
      return finish(parsed, () => db.transaction((tx) => storeCampaignMapper(tx, profileId, parsed.records)));
    }
    case 'asin_mapper': {
      const parsed = parseAsinMapper(sheet.headers, sheet.rows);
      return finish(parsed, () => db.transaction((tx) => storeAsinMapper(tx, profileId, parsed.records)));
    }
    default:
      throw new Error(`No ingester wired for in-scope report type "${reportType}"`);
  }
}

/**
 * Ingest a detected Inventory / PO / Shipment export. Seller Central files are
 * parsed and stored under this profile; Vendor Central files are recognised and
 * logged (their parser lands in the Vendor Central phase). The profile is the
 * tenant key, so inventory data lives in the same brand as the ads/sales data.
 */
async function ingestOpsSheet(
  profileId: string,
  filename: string,
  label: string,
  sheet: SheetData
): Promise<FileUploadResult> {
  const ops = detectOpsFile(sheet.headers, sheet.preamble)!;
  const base: Omit<FileUploadResult, 'status'> = {
    filename: label,
    ...(sheet.partial ? {} : { rowsRead: sheet.rows.length }),
  };
  const typeLabel = OPS_FILE_TYPES[ops.fileType].label;
  if (!OPS_FILE_TYPES[ops.fileType].inScope) {
    return {
      ...base,
      status: 'skipped',
      message: `${typeLabel} recognised — its parser lands in a later phase; nothing stored yet.`,
    };
  }
  const uploadId = randomUUID();
  const ctx: ParseContext = {
    nameDates: datesFromFilename(sheet.sheetName) ?? datesFromFilename(filename),
    preamble: sheet.preamble,
  };
  try {
    const out = await db.transaction((tx) => ingestScFile(tx, profileId, uploadId, ops.fileType, sheet, ctx));
    const warn = out.warnings.length ? { warnings: out.warnings } : {};
    if (out.error) return { ...base, status: 'error', message: out.error, ...warn };
    return {
      ...base,
      status: 'stored',
      rowsStored: out.rows,
      message: `Stored ${typeLabel}.`,
      ...(out.from ? { from: out.from } : {}),
      ...(out.to ? { to: out.to } : {}),
      ...warn,
    };
  } catch (err) {
    return { ...base, status: 'error', message: `Failed to store ${typeLabel}: ${(err as Error).message}` };
  }
}

export async function finalize(
  base: Omit<FileUploadResult, 'status'>,
  parsed: ParseResult<object>,
  write: () => Promise<void>
): Promise<FileUploadResult> {
  const withWarnings = parsed.warnings.length ? { warnings: parsed.warnings } : {};
  if (parsed.error) return { ...base, ...withWarnings, status: 'error', message: parsed.error };
  if (parsed.records.length === 0)
    return { ...base, ...withWarnings, status: 'skipped', message: 'No usable rows.' };

  try {
    await write();
  } catch (err) {
    return {
      ...base,
      ...withWarnings,
      status: 'error',
      message: `Failed to store: ${(err as Error).message}`,
    };
  }
  const dates = parsed.records
    .map((r) => ('date' in r ? (r.date as string) : null))
    .filter((d): d is string => !!d)
    .sort();
  return {
    ...base,
    ...withWarnings,
    status: 'stored',
    rowsStored: parsed.records.length,
    ...(dates.length ? { from: dates[0]!, to: dates[dates.length - 1]! } : {}),
  };
}

/** Write one entry to the upload audit log (never throws). */
export async function log(
  profileId: string,
  r: FileUploadResult,
  sheet: string | null = null,
  id: string = randomUUID()
): Promise<void> {
  try {
    await db.insert(uploads).values({
      id,
      profileId,
      filename: r.filename,
      sheet,
      reportType: r.reportType ?? null,
      status: r.status,
      dateFrom: r.from ?? null,
      dateTo: r.to ?? null,
      rowsRead: r.rowsRead ?? 0,
      rowsStored: r.rowsStored ?? 0,
      message: [r.message, ...(r.warnings ?? [])].filter(Boolean).join(' | ') || null,
    });
  } catch (err) {
    logger.error('Failed to write the upload log entry', { err, profileId, filename: r.filename });
  }
}
