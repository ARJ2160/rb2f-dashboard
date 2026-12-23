import { isIsoDate } from '@dash/shared';
import { and, eq, inArray, or } from 'drizzle-orm';
import { fileDateRange, inferDateOrder, str, toISODate } from '../blinkit/ingestion/clean';
import { db, type Tx } from '../db/client';
import type { fkAdCampaign, fkAdFsn } from '../flipkart/schema';
import type { myAdCampaign, myAdProduct } from '../myntra/schema';
import { exportPeriod } from './imports';
import type { Sheet } from './sheet-reader';

type AdTable = typeof fkAdCampaign | typeof fkAdFsn | typeof myAdCampaign | typeof myAdProduct;
type AdRow = AdTable['$inferInsert'];
type Parsed<T> = { records: T[]; warnings: string[] };

// Flipkart can have two Date columns. One contains reporting days, the other
// holds campaign schedules such as "01 Dec '26 - Till budget ends".
function reportDateColumn(s: Sheet) {
  return s.headers.findIndex(
    (h, i) =>
      ['date', 'report date', 'impression date'].includes(h) &&
      s.rows.some((r) => {
        const value = str(r[i]);
        return (
          value &&
          !/^(date|report date|impression date)$/i.test(value) &&
          !/\s[-–—]\s|till budget ends/i.test(value)
        );
      })
  );
}

// Partition before aggregating so each parser keeps its existing natural key
// within a day. An undated export remains one indivisible period.
export function byAdDate<T extends AdRow>(
  parse: (s: Sheet, profileId: string, from: string, to: string) => Parsed<T>
) {
  return (s: Sheet, profileId: string, from: string, to: string): Parsed<T> => {
    const col = reportDateColumn(s);
    if (col < 0) return parse(s, profileId, from, to);

    const order = inferDateOrder(
      s.rows.map((r) => r[col]),
      s.fileName
    );
    const campaign = s.headers.indexOf('campaign name');
    const id = s.headers.indexOf('campaign id');
    const groups = new Map<string, unknown[][]>();
    let bad = 0;
    for (const row of s.rows) {
      // Appended daily reports sometimes put a date on a repeated header.
      if (
        str(row[campaign]).toLowerCase() === 'campaign name' &&
        str(row[id]).toLowerCase() === 'campaign id'
      )
        continue;
      const value = row[col];
      const day = toISODate(
        typeof value === 'string' && /^\d{5}$/.test(value) ? Number(value) : value,
        order
      );
      if (!day || !isIsoDate(day)) {
        bad++;
        continue;
      }
      const rows = groups.get(day) ?? [];
      rows.push(row);
      groups.set(day, rows);
    }
    const records: T[] = [];
    const warnings: string[] = [];
    if (bad) warnings.push(`${bad} ad row(s) without a valid reporting date skipped.`);
    for (const [day, rows] of groups) {
      const result = parse({ ...s, rows }, profileId, day, day);
      for (const r of result.records) records.push(r);
      warnings.push(...result.warnings);
    }
    const outside = [...groups.keys()].filter((d) => from && to && (d < from || d > to)).sort();
    if (outside.length) {
      warnings.push(
        `${outside.length} day(s) starting ${outside[0]} fall outside ${from} to ${to}. Stored under their actual dates.`
      );
    }
    return { records, warnings };
  };
}

export async function storeDsrAds<T extends AdRow>(
  table: AdTable,
  s: Sheet,
  profileId: string,
  opts: { from?: string; to?: string },
  parse: (s: Sheet, profileId: string, from: string, to: string) => Parsed<T>,
  insert: (tx: Tx, rows: T[]) => Promise<unknown>
) {
  const window =
    fileDateRange(s.fileName) || opts.from || opts.to || reportDateColumn(s) < 0
      ? exportPeriod(s.fileName, opts)
      : null;
  const { records, warnings } = parse(s, profileId, window?.[0] ?? '', window?.[1] ?? '');
  if (!records.length) return { rowsStored: 0, warnings };

  const days = [
    ...new Set(records.filter((r) => r.periodFrom === r.periodTo).map((r) => r.periodFrom)),
  ].sort();
  // Retire the old aggregate for this exact file window and replace only
  // the days actually supplied. Both operations commit with the new rows.
  const old =
    window && window[0] !== window[1]
      ? and(eq(table.periodFrom, window[0]), eq(table.periodTo, window[1]))
      : undefined;
  const daily = days.length
    ? and(eq(table.periodFrom, table.periodTo), inArray(table.periodFrom, days))
    : undefined;
  const target = or(old, daily);
  if (!target) throw new Error('Missing ad reporting period.');
  await db.transaction(async (tx) => {
    await tx.delete(table).where(and(eq(table.profileId, profileId), target));
    for (let i = 0; i < records.length; i += 1000) {
      await insert(tx, records.slice(i, i + 1000));
    }
  });
  return {
    rowsStored: records.length,
    from: days[0] ?? records[0]!.periodFrom,
    to: days.at(-1) ?? records[0]!.periodTo,
    ...(warnings.length ? { warnings } : {}),
  };
}
