import type { ZpChannel } from '@dash/shared/zepto';
import { and, eq, inArray, or } from 'drizzle-orm';
import { db, type Tx } from '#api/db/client';
import { invalidateZpDims } from './reports/dims';
import { resolveSkuNames } from './sku-names';
import type { CampMapRow, InvRow, SalesRow, parseSkuMapper } from './parsers';
import {
  zpAdCampaign,
  zpAdCity,
  zpAdKeyword,
  zpAdProduct,
  zpCampaignMap,
  zpInventory,
  zpSales,
  zpSkuMap,
  zpSkuNameMap,
} from './schema';

// ── Store ────────────────────────────────────────────────────────────

async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

export async function storeSales(profileId: string, dates: string[], rows: SalesRow[]) {
  await db.transaction(async (tx: Tx) => {
    await tx.delete(zpSales).where(and(eq(zpSales.profileId, profileId), inArray(zpSales.date, dates)));
    await chunked(rows, 1000, (part) => tx.insert(zpSales).values(part));
  });
  return rows.length;
}

export async function storeInventory(profileId: string, snapshot: string, rows: InvRow[]) {
  await db.transaction(async (tx: Tx) => {
    await tx
      .delete(zpInventory)
      .where(and(eq(zpInventory.profileId, profileId), eq(zpInventory.snapshotDate, snapshot)));
    await chunked(rows, 1000, (part) => tx.insert(zpInventory).values(part));
  });
  return rows.length;
}

export async function storeAdRows<T>(
  table: typeof zpAdCampaign | typeof zpAdKeyword | typeof zpAdProduct | typeof zpAdCity,
  profileId: string,
  channel: ZpChannel,
  from: string,
  to: string,
  dates: string[],
  rows: T[],
  insert: (tx: Tx, part: T[]) => Promise<unknown>
) {
  await db.transaction(async (tx: Tx) => {
    // Replace this window and any individual days in a dated export. This also removes an older
    // undated version of the same export without disturbing other channels, profiles or report types.
    const window = from && to ? and(eq(table.periodFrom, from), eq(table.periodTo, to)) : undefined;
    const days = dates.length
      ? and(eq(table.periodFrom, table.periodTo), inArray(table.periodFrom, dates))
      : undefined;
    const target = window && days ? or(window, days) : (days ?? window);
    if (!target) throw new Error('Missing ad reporting period.');
    await tx.delete(table).where(and(eq(table.profileId, profileId), eq(table.channel, channel), target));
    await chunked(rows, 1000, (part) => insert(tx, part));
  });
  return rows.length;
}

export async function storeSkuMap(profileId: string, { records, names }: ReturnType<typeof parseSkuMapper>) {
  if (!records.length && !names.length) return 0;
  await db.transaction(async (tx: Tx) => {
    if (names.length) {
      await tx.delete(zpSkuNameMap).where(eq(zpSkuNameMap.profileId, profileId));
      await chunked(names, 1000, (part) => tx.insert(zpSkuNameMap).values(part));
    } else {
      await tx.delete(zpSkuMap).where(eq(zpSkuMap.profileId, profileId));
      await chunked(records, 1000, (part) => tx.insert(zpSkuMap).values(part));
    }
  });
  return records.length + names.length;
}

/** One refresh per GCS batch, including when a later sync brings only new reports.
 *  Replace inferred matches atomically and leave explicitly mapped IDs alone. */
export async function refreshZeptoSkuNames(profileId: string) {
  const names = await db.select().from(zpSkuNameMap).where(eq(zpSkuNameMap.profileId, profileId));
  if (!names.length) return;
  const products = await db
    .select({ skuId: zpSales.skuId, skuName: zpSales.skuName })
    .from(zpSales)
    .where(eq(zpSales.profileId, profileId))
    .union(
      db.select({ skuId: zpAdProduct.productId, skuName: zpAdProduct.productName })
        .from(zpAdProduct)
        .where(eq(zpAdProduct.profileId, profileId))
    )
    .union(
      db.select({ skuId: zpInventory.skuCode, skuName: zpInventory.skuName })
        .from(zpInventory)
        .where(eq(zpInventory.profileId, profileId))
    );
  const rows = resolveSkuNames(profileId, names, products);
  await db.transaction(async (tx: Tx) => {
    await tx.delete(zpSkuMap).where(and(eq(zpSkuMap.profileId, profileId), eq(zpSkuMap.byName, true)));
    await chunked(rows, 1000, (part) => tx.insert(zpSkuMap).values(part).onConflictDoNothing());
  });
  invalidateZpDims(profileId);
}

export async function storeCampaignMap(profileId: string, rows: CampMapRow[]) {
  await db.transaction(async (tx: Tx) => {
    await tx.delete(zpCampaignMap).where(eq(zpCampaignMap.profileId, profileId));
    await chunked(rows, 1000, (part) => tx.insert(zpCampaignMap).values(part));
  });
  return rows.length;
}
