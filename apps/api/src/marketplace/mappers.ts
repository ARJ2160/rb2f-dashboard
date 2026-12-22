import { num, str } from '../blinkit/ingestion/clean';
import type { Sheet } from './sheet-reader';

function clean(value: unknown) {
  const text = str(value);
  return /^(?:-+|#?n\/?a|#ref!|#value!|#div\/0!|null)$/i.test(text) ? '' : text;
}

function column(s: Sheet, ...names: string[]) {
  for (const name of names) {
    const index = s.headers.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

type Entry = { id: string; title: string; sellingPrice: number; category: string };

// Multiple sizes of the same style are one dimension. A later variant can
// supply a missing field, but conflicting categories should be visible.
function readMapper(s: Sheet, ...keys: string[]) {
  const key = column(s, ...keys);
  const title = column(s, 'title', 'product');
  const price = column(s, 'selling price');
  const category = column(s, 'category');
  const byId = new Map<string, Entry>();
  const conflicts = new Set<string>();
  const warnings: string[] = [];
  for (const row of s.rows) {
    const id = clean(row[key]);
    if (!id || /^(grand )?total$/i.test(id)) continue;
    const entry = byId.get(id) ?? { id, category: '', title: '', sellingPrice: 0 };
    const cat = clean(row[category]);
    if (cat && entry.category && cat.toUpperCase() !== entry.category.toUpperCase()) conflicts.add(id);
    entry.category ||= cat;
    entry.title ||= clean(row[title]);
    entry.sellingPrice ||= num(row[price]);
    byId.set(id, entry);
  }
  const entries = [...byId.values()];
  const missing = entries.filter((e) => !e.category);
  if (!entries.length || missing.length === entries.length) {
    return { entries: [], warnings: ['No valid identifier and category pairs. Existing mappings kept.'] };
  }
  if (conflicts.size)
    warnings.push(`${conflicts.size} conflicting categories. Kept the first non-empty value per identifier.`);
  if (missing.length) {
    for (const item of missing) item.category = 'UNMAPPED';
    warnings.push(
      `${missing.length} of ${entries.length} identifiers have no category and are shown as UNMAPPED.`
    );
  }
  return { entries, warnings };
}

export function parseStyleMapper(s: Sheet, profileId: string) {
  const { entries, warnings } = readMapper(s, 'style id', 'style');
  return { records: entries.map(({ id, ...fields }) => ({ profileId, styleId: id, ...fields })), warnings };
}

// A seller SKU shared by two styles is unsafe for resolving an unknown Style ID.
export function styleSkuAliases(s: Sheet, profileId: string) {
  const style = column(s, 'style id', 'style');
  const seller = column(s, 'seller sku');
  const bySku = new Map<string, string | null>();
  if (seller >= 0) {
    for (const row of s.rows) {
      const styleId = clean(row[style]);
      const sku = clean(row[seller]);
      if (!sku || !styleId || /^(grand )?total$/i.test(styleId)) continue;
      const prior = bySku.get(sku);
      bySku.set(sku, prior === undefined || prior === styleId ? styleId : null);
    }
  }
  return [...bySku].flatMap(([sellerSku, styleId]) => (styleId ? [{ profileId, sellerSku, styleId }] : []));
}

export function parseSkuMapper(s: Sheet, profileId: string) {
  const { entries, warnings } = readMapper(s, 'sku', 'product');
  return { records: entries.map(({ id, ...fields }) => ({ profileId, sku: id, ...fields })), warnings };
}

export function parseCampaignMapper(s: Sheet, profileId: string) {
  const { entries, warnings } = readMapper(s, 'campaign name', 'campaign');
  return {
    records: entries.map(({ id, category }) => ({ profileId, campaignName: id, category })),
    warnings,
  };
}
