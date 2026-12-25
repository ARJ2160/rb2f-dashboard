import { ME_REPORT_LABEL, type MeReportType } from '@dash/shared/meesho';
import { and, eq, inArray } from 'drizzle-orm';
import { inferDateOrder, num, str, toISODate } from '#api/ingestion/clean';
import { parseSkuMapper } from '#api/marketplaces/retail/mappers';
import { hasMapperColumns, unknownReport } from '#api/marketplaces/retail/sheet-reader';
import { db, type Tx } from '#api/db/client';
import { toUtf8Csv } from '#api/ingestion/csv-encoding';
import { invalidateMeDims } from './reports/dims';
import { readMeeshoWorkbook, type Sheet } from './sheet-reader';
import { meDailySkuSales, meOrderAgg, meSkuMap } from './schema';

/* Meesho ingestion. BR = gross (sku × day × state); Orders → net buckets by
   status. Ads are entered manually. A BR may also include order statuses. */
export interface MeFileResult {
  filename: string;
  sheet?: string;
  status: 'stored' | 'skipped' | 'error';
  reportType?: MeReportType;
  from?: string;
  to?: string;
  rowsRead?: number;
  rowsStored?: number;
  message?: string;
  warnings?: string[];
}

const colOf = (s: Sheet, ...names: string[]) => {
  for (const n of names) {
    const i = s.headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
};
const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
const has = (s: Sheet, ...names: string[]) => names.some((n) => s.headers.includes(n));

const priceHeaders = ['supplier discounted price', 'supplier listed price'];
const statusHeaders = ['order status', 'status', 'reason for credit entry'];

export function detectMeesho(s: Sheet): MeReportType {
  if (!has(s, 'sku')) return 'unknown';
  const dated = has(s, 'order date', 'date');
  const status = has(s, ...statusHeaders);
  const hasAmounts = has(s, 'units', 'quantity') && has(s, 'revenue', 'gmv', 'sales', ...priceHeaders);
  // A BR can be a list of orders with a credit reason. An explicitly selected
  // Orders export still belongs to the independent net feed.
  if (dated && status && /(?:^|[/_ -])orders(?:[/_ .-]|$)/i.test(s.fileName)) return 'me_orders';
  if (
    dated &&
    hasAmounts &&
    (has(s, 'reason for credit entry') || /(?:^|[/_ -])br(?:[/_ .-]|$)/i.test(s.fileName))
  )
    return 'me_br';
  if (dated && status) return 'me_orders';
  if (dated && hasAmounts) return 'me_br';
  if (hasAmounts) return 'unknown';
  if (hasMapperColumns(s, 'sku')) return 'me_sku_mapper';
  return 'unknown';
}

type SalesRow = typeof meDailySkuSales.$inferInsert;
type OrderRow = typeof meOrderAgg.$inferInsert;

function amountColumns(s: Sheet) {
  return {
    total: colOf(s, 'revenue', 'gmv', 'sales', 'order amount', 'total order value', 'order value'),
    discounted: colOf(s, 'supplier discounted price'),
    listed: colOf(s, 'supplier listed price'),
  };
}

function lineRevenue(row: unknown[], cols: ReturnType<typeof amountColumns>, units: number) {
  // Revenue/GMV is a line total. Supplier prices are per unit, inclusive of tax.
  const supplied = (i: number) => {
    const v = str(cell(row, i));
    return !v || /^(?:-+|#?n\/?a|null)$/i.test(v) ? null : num(v);
  };
  const total = supplied(cols.total);
  if (total != null) return total;
  const price = supplied(cols.discounted) ?? supplied(cols.listed);
  return price == null ? null : price * units;
}

function statusTotals() {
  return { netUnits: 0, netRevenue: 0, returnedUnits: 0, cancelledUnits: 0, rtoUnits: 0 };
}

function addStatus(row: SalesRow | OrderRow, status: string, units: number, amount: number) {
  const k = status.toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (k.includes('rto')) row.rtoUnits = (row.rtoUnits ?? 0) + units;
  else if (k.includes('return')) row.returnedUnits = (row.returnedUnits ?? 0) + units;
  else if (k.includes('cancel')) row.cancelledUnits = (row.cancelledUnits ?? 0) + units;
  else if (/^(delivered|completed?|order delivered)$/.test(k)) {
    row.netUnits = (row.netUnits ?? 0) + units;
    row.netRevenue = (row.netRevenue ?? 0) + amount;
    if ('deliveredUnits' in row) row.deliveredUnits = (row.deliveredUnits ?? 0) + units;
  }
}

function customerState(value: unknown) {
  const label = str(value).replace(/\s+/g, ' ');
  if (/^tamil\s*nadu$/i.test(label)) return 'Tamil Nadu';
  return label.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function parseBr(s: Sheet, profileId: string) {
  const c = {
    date: colOf(s, 'date', 'order date'),
    sku: colOf(s, 'sku'),
    state: colOf(s, 'state'),
    title: colOf(s, 'title', 'product'),
    category: colOf(s, 'category'),
    units: colOf(s, 'units', 'quantity'),
    status: colOf(s, ...statusHeaders),
    prices: amountColumns(s),
  };
  const order = inferDateOrder(
    s.rows.map((r) => cell(r, c.date)),
    s.fileName
  );
  const by = new Map<string, SalesRow>();
  let bad = 0;
  for (const r of s.rows) {
    const date = toISODate(cell(r, c.date), order);
    const sku = str(cell(r, c.sku));
    const qty = str(cell(r, c.units));
    const units = num(qty);
    const amount = lineRevenue(r, c.prices, units);
    if (!date || !sku || !qty || amount == null || /^(grand )?total$/i.test(sku)) {
      bad++;
      continue;
    }
    const state = customerState(cell(r, c.state));
    const title = str(cell(r, c.title));
    const category = str(cell(r, c.category)).replace(/^(?:0(?:\.0+)?|-+|#?n\/?a|null)$/i, '');
    const key = JSON.stringify([date, sku, state]);
    let row = by.get(key);
    if (!row) {
      row = { profileId, date, sku, state, title, category, revenue: 0, units: 0 };
      by.set(key, row);
    }
    row.title ||= title;
    row.category ||= category;
    if (category && category.toUpperCase() !== row.category.toUpperCase()) row.category = 'UNMAPPED';
    row.revenue = (row.revenue ?? 0) + amount;
    row.units = (row.units ?? 0) + units;
    const status = str(cell(r, c.status));
    if (status) {
      if (row.netUnits == null) Object.assign(row, statusTotals());
      addStatus(row, status, units, amount);
    }
  }
  const records = [...by.values()];
  const dates = [...new Set(records.map((r) => r.date))].sort();
  return {
    records,
    dates,
    warnings: bad ? [`${bad} BR row(s) missing date, SKU, quantity or price skipped.`] : [],
  };
}

export function parseOrders(s: Sheet, profileId: string) {
  const c = {
    date: colOf(s, 'order date', 'date'),
    sku: colOf(s, 'sku'),
    status: colOf(s, ...statusHeaders),
    units: colOf(s, 'units', 'quantity'),
    prices: amountColumns(s),
  };
  const order = inferDateOrder(
    s.rows.map((r) => cell(r, c.date)),
    s.fileName
  );
  const by = new Map<string, OrderRow>();
  let bad = 0;
  for (const r of s.rows) {
    const date = toISODate(cell(r, c.date), order);
    const sku = str(cell(r, c.sku));
    if (!date || !sku) {
      bad++;
      continue;
    }
    const key = JSON.stringify([date, sku]);
    let row = by.get(key);
    if (!row) {
      row = { profileId, date, sku, deliveredUnits: 0, ...statusTotals() };
      by.set(key, row);
    }
    const units = str(cell(r, c.units)) ? num(cell(r, c.units)) : 1;
    addStatus(row, str(cell(r, c.status)), units, lineRevenue(r, c.prices, units) ?? 0);
  }
  const records = [...by.values()];
  const dates = [...new Set(records.map((r) => r.date))].sort();
  return { records, dates, warnings: bad ? [`${bad} order row(s) without a valid Date / SKU skipped.`] : [] };
}

export { parseSkuMapper };

async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}
async function storeSales(profileId: string, dates: string[], rows: SalesRow[]) {
  await db.transaction(async (tx: Tx) => {
    await tx
      .delete(meDailySkuSales)
      .where(and(eq(meDailySkuSales.profileId, profileId), inArray(meDailySkuSales.date, dates)));
    await chunked(rows, 1000, (p) => tx.insert(meDailySkuSales).values(p));
  });
  return rows.length;
}
async function storeOrders(profileId: string, dates: string[], rows: OrderRow[]) {
  await db.transaction(async (tx: Tx) => {
    await tx
      .delete(meOrderAgg)
      .where(and(eq(meOrderAgg.profileId, profileId), inArray(meOrderAgg.date, dates)));
    await chunked(rows, 1000, (p) => tx.insert(meOrderAgg).values(p));
  });
  return rows.length;
}
async function replaceMap(profileId: string, rows: (typeof meSkuMap.$inferInsert)[]) {
  await db.transaction(async (tx: Tx) => {
    await tx.delete(meSkuMap).where(eq(meSkuMap.profileId, profileId));
    await chunked(rows, 1000, (p) => tx.insert(meSkuMap).values(p));
  });
  return rows.length;
}

export async function ingestMeeshoFile(
  profileId: string,
  filename: string,
  raw: Buffer
): Promise<MeFileResult[]> {
  let sheets: Sheet[];
  try {
    sheets = readMeeshoWorkbook(toUtf8Csv(raw), filename);
  } catch (err) {
    return [{ filename, status: 'error', message: `Could not read file: ${(err as Error).message}` }];
  }
  const results: MeFileResult[] = [];
  for (const s of sheets) {
    const type = detectMeesho(s);
    const base: Omit<MeFileResult, 'status'> = {
      filename,
      sheet: s.sheetName,
      reportType: type,
      rowsRead: s.rows.length,
    };
    if (type === 'unknown') {
      const message = /(?:^|[/_ -])br(?:[/_ .-]|$)/i.test(filename)
        ? 'Meesho BR requires an order date, SKU, quantity and a sales amount or supplier price in the same header row.'
        : unknownReport(s, 'Meesho');
      results.push({ ...base, status: 'skipped', message });
      continue;
    }
    try {
      if (type === 'me_br') {
        const p = parseBr(s, profileId);
        const stored = p.records.length ? await storeSales(profileId, p.dates, p.records) : 0;
        results.push({
          ...base,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          ...(p.dates.length ? { from: p.dates[0]!, to: p.dates[p.dates.length - 1]! } : {}),
          ...(p.warnings.length ? { warnings: p.warnings } : {}),
        });
      } else if (type === 'me_orders') {
        const p = parseOrders(s, profileId);
        const stored = p.records.length ? await storeOrders(profileId, p.dates, p.records) : 0;
        results.push({
          ...base,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          ...(p.dates.length ? { from: p.dates[0]!, to: p.dates[p.dates.length - 1]! } : {}),
          ...(p.warnings.length ? { warnings: p.warnings } : {}),
        });
      } else {
        const p = parseSkuMapper(s, profileId);
        const stored = p.records.length ? await replaceMap(profileId, p.records) : 0;
        results.push({
          ...base,
          status: stored ? 'stored' : 'skipped',
          rowsStored: stored,
          ...(p.warnings.length ? { warnings: p.warnings } : {}),
        });
      }
    } catch (err) {
      results.push({ ...base, status: 'error', message: (err as Error).message });
    }
  }
  if (results.some((r) => r.status === 'stored')) invalidateMeDims(profileId);
  return results;
}
export { ME_REPORT_LABEL };
