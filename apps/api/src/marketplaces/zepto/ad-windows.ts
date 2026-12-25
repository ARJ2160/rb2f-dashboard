/* Which stored Zepto ad-report windows count toward a dashboard date range, and how much of each.

   Zepto ad reports carry no per-row date: each file is stored against its export window
   [from, to] — the date range picked on the ingest page (it is written into the GCS object
   name). For a selected range every day is assigned to exactly ONE window per channel, so
   overlapping uploads (e.g. a monthly file plus daily files) are never double counted:

     1. A window that lies entirely inside the range wins its days — widest first — so a
        monthly export viewed over that month (or longer) is used whole, exactly.
     2. A day that no contained window covers falls to the narrowest overlapping window
        (a single-day file beats a weekly one beats a monthly one), and that window's
        total is spread evenly over its days.

   weight = days assigned to the window / window length.
   weight 1 → the window's totals are used whole (exact); weight < 1 → prorated (an estimate). */

export interface AdWindow {
  channel: string;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD, inclusive
}

export interface WeightedWindow extends AdWindow {
  weight: number;
}

const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const lengthDays = (w: AdWindow) => Math.round((toMs(w.to) - toMs(w.from)) / DAY_MS) + 1;

export function pickAdWindows(windows: readonly AdWindow[], from: string, to: string): WeightedWindow[] {
  const rangeFrom = toMs(from);
  const rangeTo = toMs(to);
  if (!(rangeFrom <= rangeTo)) return [];

  const byChannel = new Map<string, AdWindow[]>();
  for (const w of windows) {
    if (w.to < w.from || w.to < from || w.from > to) continue; // malformed or no overlap
    const list = byChannel.get(w.channel) ?? [];
    list.push(w);
    byChannel.set(w.channel, list);
  }

  const out: WeightedWindow[] = [];
  for (const list of byChannel.values()) {
    const ranked = list
      .map((w) => ({ w, len: lengthDays(w), inside: w.from >= from && w.to <= to }))
      .sort((x, y) => {
        if (x.inside !== y.inside) return x.inside ? -1 : 1;
        if (x.len !== y.len) return x.inside ? y.len - x.len : x.len - y.len;
        return x.w.from.localeCompare(y.w.from) || x.w.to.localeCompare(y.w.to);
      });

    const days = new Map<(typeof ranked)[number], number>();
    const start = Math.max(rangeFrom, Math.min(...ranked.map((r) => toMs(r.w.from))));
    const end = Math.min(rangeTo, Math.max(...ranked.map((r) => toMs(r.w.to))));
    for (let d = start; d <= end; d += DAY_MS) {
      const day = toIso(d);
      const pick = ranked.find((r) => r.w.from <= day && r.w.to >= day);
      if (pick) days.set(pick, (days.get(pick) ?? 0) + 1);
    }
    for (const [r, n] of days) out.push({ channel: r.w.channel, from: r.w.from, to: r.w.to, weight: n / r.len });
  }
  return out;
}
