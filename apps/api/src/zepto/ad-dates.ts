import { toISODate } from '../blinkit/ingestion/clean';

/* Per-row dates in Zepto ad exports (campaign / keyword / product reports with a `Date` column).

   Zepto writes text dates month-first — `07-01-2026` is 1 July. Two things go wrong downstream:
     • text read day-first turns 1 July into 7 January;
     • a file opened and re-saved in Excel (day-first locale) has every date whose day ≤ 12
       converted into a real date cell with day and month SWAPPED (1 July → 7 Jan, 6 Dec →
       12 Jun), while dates Excel could not read day-first (`07-13-2026`) stay as month-first text.

   Decided once per column, never per cell:
     text  → a part > 12 settles the order; otherwise the order that puts more dates inside the
             upload window; otherwise month-first (Zepto's own format).
     cells → swapped when the text proves month-first (Excel only converted the rest), or when
             swapping puts more dates inside the upload window, or when the dates form a
             "same day, consecutive months" run that only makes sense swapped (1 Jan, 1 Feb …
             1 Jul = 1–7 July). */

const PARTS = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/;

const swapIso = (iso: string): string | null => {
  const [y, m, d] = iso.split('-');
  return Number(d) <= 12 ? `${y}-${d}-${m}` : null;
};

export function adDateReader(values: readonly unknown[], window: [string, string] | null): (v: unknown) => string | null {
  const inside = (iso: string | null) => !!iso && !!window && iso >= window[0] && iso <= window[1];

  // ── text cells ──
  let dmy = 0,
    mdy = 0;
  const texts: string[] = [];
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const m = v.trim().match(PARTS);
    if (!m) continue;
    texts.push(v);
    if (Number(m[1]) > 12 && Number(m[2]) <= 12) dmy++;
    else if (Number(m[2]) > 12 && Number(m[1]) <= 12) mdy++;
  }
  let order: 'dmy' | 'mdy' = 'mdy';
  if (dmy !== mdy) order = dmy > mdy ? 'dmy' : 'mdy';
  else if (window) {
    const inD = texts.filter((t) => inside(toISODate(t, 'dmy'))).length;
    const inM = texts.filter((t) => inside(toISODate(t, 'mdy'))).length;
    if (inD > inM) order = 'dmy';
  }

  // ── real date cells (Excel serials / Date objects) ──
  const cells = [...new Set(values.filter((v) => typeof v === 'number' || v instanceof Date).map((v) => toISODate(v)))]
    .filter((x): x is string => !!x)
    .sort();
  let swap = false;
  if (cells.length && cells.every((c) => swapIso(c))) {
    if (mdy > 0) swap = true;
    else if (window && cells.filter((c) => inside(swapIso(c))).length > cells.filter(inside).length) swap = true;
    else if (cells.length > 1) {
      // 2026-01-07, 2026-02-07 … : one day-of-month across consecutive months → really 1–7 July.
      const days = new Set(cells.map((c) => c.slice(8)));
      const swapped = cells.map((c) => swapIso(c)!).sort();
      const spanDays = (Date.parse(swapped[swapped.length - 1]!) - Date.parse(swapped[0]!)) / 86_400_000;
      if (days.size === 1 && spanDays < cells.length + 7) swap = true;
    }
  }

  return (v: unknown) => {
    if (typeof v === 'number' || v instanceof Date) {
      const iso = toISODate(v);
      return iso && swap ? (swapIso(iso) ?? iso) : iso;
    }
    return toISODate(v, order);
  };
}
