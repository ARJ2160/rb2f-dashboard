import type { GcsFileResult, Marketplace } from '@dash/shared';
import { db } from '#api/db/client';
import { gcsObjects } from '#api/db/schema';
import { processMarketplaceFile, type SheetResult } from '#api/ingestion/process-marketplace';
import { log } from '#api/lib/logger';
import type { GcsClient, GcsObject } from './gcs-client';

export async function ingestObject(
  client: Pick<GcsClient, 'download'>,
  profileId: string,
  obj: GcsObject,
  file: string,
  marketplace: Marketplace
): Promise<GcsFileResult> {
  let buffer: Buffer;
  try {
    buffer = await client.download(obj.name, obj.generation);
  } catch (err) {
    return {
      file,
      status: 'error',
      reportTypes: [],
      rowsStored: 0,
      message: `Download failed: ${(err as Error).message}`,
    };
  }
  const sheets = await processMarketplaceFile(marketplace, profileId, file, buffer);
  return summarize(file, sheets);
}

/** Per-sheet results (Amazon FileUploadResult or the Blinkit equivalent) → one result per object. */
export function summarize(file: string, sheets: SheetResult[]): GcsFileResult {
  const stored = sheets.filter((s) => s.status === 'stored');
  const status = sheets.some((s) => s.status === 'error') ? 'error' : stored.length ? 'stored' : 'skipped';
  const froms = stored
    .map((s) => s.from)
    .filter((d): d is string => !!d)
    .sort();
  const tos = stored
    .map((s) => s.to)
    .filter((d): d is string => !!d)
    .sort();
  const messages = sheets.flatMap((s) => [s.message, ...(s.warnings ?? [])]).filter((m): m is string => !!m);
  return {
    file,
    status,
    reportTypes: [...new Set(sheets.map((s) => s.reportType).filter((t): t is NonNullable<typeof t> => !!t))],
    rowsStored: stored.reduce((n, s) => n + (s.rowsStored ?? 0), 0),
    ...(froms.length ? { from: froms[0]! } : {}),
    ...(tos.length ? { to: tos[tos.length - 1]! } : {}),
    ...(messages.length ? { message: [...new Set(messages)].join(' | ') } : {}),
  };
}

export async function recordObject(profileId: string, obj: GcsObject, r: GcsFileResult): Promise<void> {
  const values = {
    generation: obj.generation,
    size: obj.size,
    objectUpdated: obj.updated ? new Date(obj.updated) : null,
    status: r.status,
    reportTypes: r.reportTypes.join(',') || null,
    rowsStored: r.rowsStored,
    dateFrom: r.from ?? null,
    dateTo: r.to ?? null,
    message: r.message ?? null,
    syncedAt: new Date(),
  };
  try {
    await db
      .insert(gcsObjects)
      .values({ profileId, objectName: obj.name, ...values })
      .onConflictDoUpdate({ target: [gcsObjects.profileId, gcsObjects.objectName], set: values });
  } catch (err) {
    log.error('Failed to record a GCS object in the ledger', { err, object: obj.name });
  }
}
