import * as XLSX from 'xlsx';

import type { Row } from '#api/lib/values';

export interface SheetData {
  sheetName: string;
  headers: string[];
  rows: Row[];
  /** Text of any metadata lines above the header row (Vendor Central puts "Viewing Range=[…]" here). */
  preamble: string[];
  /** True when read with `maxRows` — `rows` is only the first few rows. */
  partial?: boolean;
}

/** Header cells that identify "this is the real header row" in an Amazon export. */
const HEADER_TOKENS = [
  'asin',
  '(child) asin',
  '(parent) asin',
  'campaign name',
  'campaigns',
  'date',
  'start date',
  'sessions - total',
  'ordered revenue',
  'ordered units',
  'ordered product sales',
  'impressions',
  'category',
  'search query',
  'customer search term',
  'keyword',
  'searchrank',
  'glanceviews',
  // Swiggy Instamart exports (their header cells keep UNDERSCORE_CAPS; lower-cased
  // here). Listed so the header scanner locks onto the real header row of an
  // Instamart Ads/Sales export rather than an Amazon-token coincidence or a
  // metadata preamble line. Each marketplace is routed by detectInstamart after.
  'metrics_date',
  'ordered_date',
  'campaign_id',
  'item_code',
  'units_sold',
  'skucode',
  'warehouseqtyavailable',
];

const HEADER_SCAN_ROWS = 20;

/** Shared sentinel used to drop a consumed row's reference so its cells can be GC'd mid-loop. */
const EMPTY_ROW: unknown[] = [];

/**
 * Read every non-empty sheet of an .xlsx/.xls/.csv buffer into keyed rows.
 *
 * The header row is located by content rather than assumed to be row 1:
 * Vendor Central and Brand Analytics exports prepend metadata lines, and
 * hand-assembled workbooks sometimes leave a blank row at the top.
 */
export function readWorkbook(buffer: Buffer, opts: { maxRows?: number } = {}): SheetData[] {
  // For CSV/text, `raw: true` stops SheetJS from guessing types: otherwise it
  // reads "10/04/2026" as US M/D (4 Oct) before our India-aware date parser
  // ever sees the text. Numbers stay strings and are cleaned by `num()`.
  const wb = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: false,
    cellNF: false,
    cellStyles: false,
    // Dense mode stores each sheet as a 2-D array instead of an address-keyed cell map — markedly
    // less memory (and faster sheet_to_json) for the large, fully-populated report sheets we parse.
    dense: true,
    raw: !isSpreadsheetBinary(buffer),
    // Header-only preview: lets the pipeline identify a 30 MB search-term
    // export (and skip it) without parsing every row.
    ...(opts.maxRows ? { sheetRows: opts.maxRows } : {}),
  });
  const out: SheetData[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) continue;

    // Formatted text of the top rows only — for locating the header row (a
    // date-typed header cell would otherwise come back as a serial number).
    const textAoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
      range: headerRange(ws),
    });

    const headerIdx = findHeaderRow(textAoa);
    if (headerIdx < 0) {
      delete wb.Sheets[sheetName];
      continue;
    }

    const headers = dedupeHeaders((textAoa[headerIdx] ?? []).map((c) => String(c ?? '').trim()));
    const preamble = textAoa
      .slice(0, headerIdx)
      .map((r) =>
        r
          .map((c) => String(c ?? '').trim())
          .filter(Boolean)
          .join(' ')
      )
      .filter(Boolean);

    // Raw values (numbers / serial dates) for the body. `defval` is omitted so a
    // blank cell stays absent rather than allocating an empty string for every one.
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      blankrows: false,
    });
    // Drop SheetJS's own copy of this sheet now the plain AoA is built: the dense
    // grid and the AoA would otherwise both sit in memory while we build the rows.
    delete wb.Sheets[sheetName];
    if (aoa.length === 0) continue;

    const rows: Row[] = [];
    for (let i = headerIdx + 1; i < aoa.length; i++) {
      const arr = aoa[i] ?? [];
      aoa[i] = EMPTY_ROW; // release this row's parsed cells as the loop advances
      if (arr.every((c) => c === '' || c == null)) continue;
      const row: Row = {};
      headers.forEach((h, c) => {
        row[h] = arr[c] ?? '';
      });
      // Keep cells beyond the header width (e.g. a metadata line of a second
      // export pasted below the first) so parsers can still read them.
      for (let c = headers.length; c < arr.length; c++) {
        if (arr[c] !== '' && arr[c] != null) row[`__extra_${c}`] = arr[c];
      }
      rows.push(row);
    }

    out.push({ sheetName, headers, rows, preamble, ...(opts.maxRows ? { partial: true } : {}) });
  }
  return out;
}

/** .xlsx (zip, "PK") or legacy .xls (OLE2 compound file) — anything else is treated as text/CSV. */
function isSpreadsheetBinary(buf: Buffer): boolean {
  if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) return true;
  return buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
}

function headerRange(ws: XLSX.WorkSheet): XLSX.Range {
  const r = XLSX.utils.decode_range(ws['!ref']!);
  return { s: r.s, e: { r: Math.min(r.e.r, r.s.r + HEADER_SCAN_ROWS - 1), c: r.e.c } };
}

/**
 * The header is the row that carries a known header token. Among such rows we
 * pick the WIDEST — so a "key, value" metadata line whose key happens to be a
 * token (e.g. Brand Analytics' `Category, Beauty-Fragrance` preamble) never
 * wins over the real, many-column header below it. Falls back to the first
 * non-trivial row when no token is found at all.
 */
function findHeaderRow(textAoa: unknown[][]): number {
  let firstNonTrivial = -1;
  let best = -1;
  let bestCells = 0;
  for (let i = 0; i < Math.min(textAoa.length, HEADER_SCAN_ROWS); i++) {
    const cells = (textAoa[i] ?? [])
      .map((c) =>
        String(c ?? '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);
    if (cells.length < 2) continue;
    if (firstNonTrivial < 0) firstNonTrivial = i;
    if (cells.some((c) => HEADER_TOKENS.includes(c)) && cells.length > bestCells) {
      best = i;
      bestCells = cells.length;
    }
  }
  return best >= 0 ? best : firstNonTrivial;
}

function dedupeHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = h || `__col_${i}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base} (${n + 1})`;
  });
}
