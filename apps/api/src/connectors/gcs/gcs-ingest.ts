/**
 * GCS warehouse ingest: upload report files to the correct bucket path.
 *
 * Object name pattern:
 *   <brand>/<marketplace>/<report folder>/<filename>
 *   e.g. eatopia/amazon/seller_central/BR_2026-10-01.csv
 *        eatopia/blinkit/total_sales/eatopia_total_sales_20261001_20261027.csv
 *
 * After uploading, callers can trigger a GCS sync so the data appears in the
 * dashboard immediately.
 */

import { createHash } from 'node:crypto';

import { env } from '#api/config/env';
import { resolveBlinkitAdReportType } from '#api/marketplaces/blinkit/ingestion/ad-report-type';
import { fileDateRange } from '#api/ingestion/clean';
import { buildFilename } from '#api/ingestion/filename';
import { GcsClient, GcsError, READ_WRITE_SCOPE } from './gcs-client';
import { marketplaceFolder, type Marketplace } from './paths';

import { findReportType, type ReportType } from '@dash/shared/report-catalog';
export * from '@dash/shared/report-catalog';

export { buildFilename, resolveBlinkitAdReportType };

// ── Content-type helper ───────────────────────────────────────────────────────

export function mimeForFilename(filename: string): string {
  const ext = filename.includes('.') ? '.' + filename.split('.').pop()!.toLowerCase() : '';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

/** YYYY-MM-DD validation — rejects obviously invalid dates. */
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return !isNaN(d.getTime());
}

// ── Upload service ────────────────────────────────────────────────────────────

export interface IngestFileResult {
  filename: string;
  objectName: string;
  size: number;
  status: 'uploaded' | 'date_conflict' | 'error';
  message?: string;
}

/** Build the GCS object name for a file: `<brand>/<marketplace>/<folder>/<filename>` */
export function objectName(brand: string, reportType: ReportType, filename: string): string {
  return `${brand}/${marketplaceFolder(reportType.marketplace)}/${reportType.folder}/${filename}`;
}

type UploadFile = { reportType: ReportType; name: string; buffer: Buffer };

async function duplicateDateWarnings(
  client: GcsClient,
  brand: string,
  files: readonly UploadFile[]
): Promise<Map<UploadFile, string>> {
  const prefixes = [...new Set(files.map(({ reportType }) => marketplaceFolder(reportType.marketplace)))];
  const listings = await Promise.all(
    prefixes.map(async (folder) => {
      const objects = await client.listObjects(`${brand}/${folder}/`);
      const datesByHash = new Map<string, Set<string>>();
      for (const obj of objects) {
        const range = fileDateRange(obj.name.split('/').at(-1)!);
        if (!obj.md5Hash || !range || range[0] > range[1]) continue;
        const dates = datesByHash.get(obj.md5Hash) ?? new Set<string>();
        dates.add(range.join(' to '));
        datesByHash.set(obj.md5Hash, dates);
      }
      return [folder, datesByHash] as const;
    })
  );
  const byMarketplace = new Map(listings);
  const warnings = new Map<UploadFile, string>();
  for (const file of files) {
    const range = fileDateRange(file.name);
    if (!range) continue;
    const hash = createHash('md5').update(file.buffer).digest('base64');
    const selectedDates = range.join(' to ');
    const dates = byMarketplace.get(marketplaceFolder(file.reportType.marketplace))?.get(hash);
    const conflictingDates = [...(dates ?? [])].filter((date) => date !== selectedDates).sort();
    if (conflictingDates.length) {
      warnings.set(
        file,
        `This exact file already exists for ${conflictingDates.join(', ')}. Selected dates are ${selectedDates}.`
      );
    }
  }
  return warnings;
}

/** Upload an array of in-memory files (each already routed to its report type) to the warehouse bucket. */
export async function uploadFilesToGcs(
  brand: string,
  files: UploadFile[],
  allowDuplicateDates = false
): Promise<IngestFileResult[]> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;

  // Build a write-capable client. On Cloud Run the metadata-server token
  // picks up whatever IAM the service account has. Note: overwriting an existing
  // object (replace-by-date) needs storage.objects.delete, so the SA must have
  // Storage Object Admin, not just Storage Object Creator.
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  if (!allowDuplicateDates) {
    const warnings = await duplicateDateWarnings(client, brand, files);
    if (warnings.size) {
      return files.map((file) => {
        const warning = warnings.get(file);
        return {
          filename: file.name,
          objectName: objectName(brand, file.reportType, file.name),
          size: file.buffer.length,
          status: warning ? 'date_conflict' : 'error',
          message: warning ?? 'Upload paused while you review the date warning for this batch.',
        };
      });
    }
  }

  const results: IngestFileResult[] = [];
  for (const file of files) {
    const name = objectName(brand, file.reportType, file.name);
    try {
      const uploaded = await client.upload(name, file.buffer, mimeForFilename(file.name));
      results.push({ filename: file.name, objectName: name, size: uploaded.size, status: 'uploaded' });
    } catch (err) {
      results.push({
        filename: file.name,
        objectName: name,
        size: file.buffer.length,
        status: 'error',
        message: err instanceof GcsError ? err.message : 'Upload failed — please retry.',
      });
    }
  }
  return results;
}

// ── Bulk upload (mixed report types, one call) ────────────────────────────────

export interface BulkIngestItem {
  original: string;
  buffer: Buffer;
  marketplace: Marketplace;
  reportTypeId: string;
}

/**
 * Upload a batch of files whose report types differ — the daily workflow where
 * someone drops all ~14 advertising exports at once. Each file is renamed to
 * the canonical format and routed to its own folder; files sharing a report
 * type + date range get "_2", "_3" … suffixes so none collide.
 *
 * Returns per-file results plus the distinct marketplaces touched (so the
 * caller can trigger one sync per marketplace).
 */
export async function uploadBulkToGcs(
  brand: string,
  startDate: string,
  endDate: string,
  items: BulkIngestItem[],
  allowDuplicateDates = false
): Promise<{
  results: IngestFileResult[];
  marketplaces: Array<Marketplace>;
}> {
  // A generic Blinkit "ads" upload is filed into its exact native subfolder
  // (ads_sales/product_listing | product_recommendation | banner_listing) and
  // named to match, so uploads mirror how the warehouse bucket is organised.
  const resolvedItems: BulkIngestItem[] = items.map((it) =>
    it.marketplace === 'blinkit' && it.reportTypeId === 'ads'
      ? { ...it, reportTypeId: resolveBlinkitAdReportType(it.original, it.buffer) ?? it.reportTypeId }
      : it
  );

  // Count per (reportType) so we can add a suffix only when a type repeats.
  const typeCounts = new Map<string, number>();
  for (const it of resolvedItems) typeCounts.set(it.reportTypeId, (typeCounts.get(it.reportTypeId) ?? 0) + 1);
  const typeSeen = new Map<string, number>();

  const results: IngestFileResult[] = [];
  const files: UploadFile[] = [];

  for (const it of resolvedItems) {
    const reportType = findReportType(it.marketplace, it.reportTypeId);
    if (!reportType) {
      results.push({
        filename: it.original,
        objectName: it.original,
        size: it.buffer.length,
        status: 'error',
        message: `Unknown report type "${it.reportTypeId}" for marketplace "${it.marketplace}".`,
      });
      continue;
    }
    const seen = (typeSeen.get(it.reportTypeId) ?? 0) + 1;
    typeSeen.set(it.reportTypeId, seen);
    const suffix = (typeCounts.get(it.reportTypeId) ?? 1) > 1 ? `_${seen}` : '';
    const filename = buildFilename(brand, it.reportTypeId, startDate, endDate, it.original, suffix);
    files.push({ reportType, name: filename, buffer: it.buffer });
  }
  const uploaded = await uploadFilesToGcs(brand, files, allowDuplicateDates);
  const marketplaces = new Set<Marketplace>();
  for (const [index, result] of uploaded.entries()) {
    if (result.status === 'uploaded') marketplaces.add(files[index]!.reportType.marketplace);
  }
  return { results: [...results, ...uploaded], marketplaces: [...marketplaces] };
}

// ── Brand creation (empty brand folder) ──────────────────────────────────────

/**
 * Marker object written at a brand's root so the (otherwise empty) brand folder
 * exists in the bucket and shows up in the brand picker before any report files
 * are uploaded. It sits at `<brand>/.keep`, NOT under a marketplace folder, so
 * the sync never lists or ingests it.
 */
export const BRAND_MARKER_OBJECT = '.keep';

/** GCS object name for a brand's marker: `<brand>/.keep`. */
export const brandMarkerObject = (brand: string): string => `${brand}/${BRAND_MARKER_OBJECT}`;

/**
 * Create a brand in the warehouse bucket by writing its marker object. Makes the
 * brand selectable in the app immediately; report files are uploaded into
 * `<brand>/<marketplace>/<folder>/` afterwards (see uploadFilesToGcs / uploadBulkToGcs).
 */
export async function createBrandInGcs(brand: string): Promise<{ brand: string; objectName: string }> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  const name = brandMarkerObject(brand);
  const body = Buffer.from(
    `Brand folder for "${brand}", created from the dashboard.\n` +
      `Upload reports into ${brand}/<marketplace>/<report folder>/.\n`,
    'utf8'
  );
  await client.upload(name, body, 'text/plain; charset=utf-8');
  return { brand, objectName: name };
}

/**
 * Delete every object under a brand's folder `<folder>/` in the warehouse
 * bucket (the marker and all report files, every marketplace). Returns the
 * count removed. Needs Storage Object Admin where the SA writes the bucket.
 */
export async function deleteBrandFiles(folder: string): Promise<number> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  const objects = await client.listObjects(`${folder}/`);
  let deleted = 0;
  for (const o of objects) {
    await client.deleteObject(o.name);
    deleted++;
  }
  return deleted;
}
