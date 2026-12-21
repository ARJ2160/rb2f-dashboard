import { str } from '../blinkit/ingestion/clean';
import type { Sheet } from './sheet-reader';
import type { zpSkuNameMap } from './schema';

type NameRow = typeof zpSkuNameMap.$inferInsert;

const PACK_SUFFIX = /\s+\d+(?:\.\d+)?\s+(?:GRAM|KILOGRAM|MILLILITRE|LITRE|PIECE|PACK)S?$/i;

// Keep size, variant and non-Latin words. Only match the entire normalized name.
export function skuNameKey(value: unknown): string {
  return str(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}&]+/gu, ' ')
    .trim();
}

// A conflict must remain unresolved even when a third row repeats the first category.
function addCategory(map: Map<string, string>, key: string, category: string) {
  if (!key || !category) return;
  const prev = map.get(key);
  if (prev === undefined) map.set(key, category);
  else if (prev.toUpperCase() !== category.toUpperCase()) map.set(key, '');
}

/** Blank headings separate independent tables. A short SKU links product names to categories
 *  across tables, never by row position. Direct full-name categories take precedence. */
export function parseSkuNames(s: Sheet, profileId: string) {
  const direct = new Map<string, string>();
  const labels = new Map<string, string>();
  const links: [string, string][] = [];
  const productNames = new Set<string>();
  const packCategories = new Map<string, string>();
  let missing = 0;
  for (let start = 0; start < s.headers.length; start++) {
    if (!s.headers[start]) continue;
    let end = start + 1;
    while (s.headers[end]) end++;
    const cols = s.headers.slice(start, end);
    const sku = cols.indexOf('sku');
    const cat = cols.indexOf('category');
    const names = cols.flatMap((h, i) => (h === 'sku name' || h === 'productname' ? [i] : []));
    for (const row of s.rows) {
      const label = sku >= 0 ? skuNameKey(row[start + sku]) : '';
      const category = cat >= 0 ? str(row[start + cat]) : '';
      // Repeated table headings in long exports are not data.
      if (
        category.toLowerCase() === 'category' &&
        (label === 'sku' || names.some((i) => ['sku name', 'productname', 'product name'].includes(skuNameKey(row[start + i]))))
      ) continue;
      if (label && category) addCategory(labels, label, category);
      for (const i of names) {
        const title = str(row[start + i]);
        const name = skuNameKey(title);
        if (!name) continue;
        if (cols[i] === 'productname' && cat < 0) productNames.add(name);
        if (cols[i] === 'sku name' && cat >= 0 && PACK_SUFFIX.test(title)) {
          const base = skuNameKey(title.replace(PACK_SUFFIX, ''));
          if (category) addCategory(packCategories, base, category);
          else packCategories.set(base, '');
        }
        if (category) addCategory(direct, name, category);
        else if (label) links.push([name, label]);
        if (cat >= 0 && !category) missing++;
      }
      if (!names.length && cat >= 0 && label && !category) missing++;
    }
    start = end;
  }

  const linked = new Map<string, string>();
  for (const [name, label] of links) {
    if (!direct.has(name)) addCategory(linked, name, labels.get(label) ?? '');
  }
  // A short SKU can itself be the entire reported name. Never manufacture an ID from it.
  const all = new Map([...labels, ...linked, ...direct]);
  // Ad titles sometimes omit the pack. Only fill titles actually listed in the product table,
  // when every size agrees and there is no explicit (or conflicting) match.
  for (const name of productNames) {
    const category = packCategories.get(name);
    if (category && !all.has(name)) all.set(name, category);
  }
  const names: NameRow[] = [];
  for (const [nameKey, category] of all) {
    if (category) names.push({ profileId, nameKey, category });
  }
  const warnings: string[] = [];
  if (missing) warnings.push(`${missing} SKU mapper row(s) without a category.`);
  const conflicts = all.size - names.length;
  if (conflicts) warnings.push(`${conflicts} name(s) with conflicting categories ignored.`);
  const unresolved = new Set(links.map(([name]) => name).filter((name) => !all.has(name)));
  if (unresolved.size) warnings.push(`${unresolved.size} linked name(s) have no matching SKU category.`);
  if (!names.length) warnings.push('No usable name mappings. Include SKU Name, SKU or ProductName and Category.');
  return { records: [], names, warnings };
}

/** A single Zepto ID may have several titles over time or across sales, ads and inventory. */
export function resolveSkuNames(
  profileId: string,
  names: NameRow[],
  products: { skuId: string; skuName: string }[]
) {
  const categories = new Map(names.map((r) => [r.nameKey, r.category]));
  const byId = new Map<string, string>();
  const titles = new Map<string, string>();
  for (const { skuId, skuName } of products) {
    const category = categories.get(skuNameKey(skuName));
    if (!category || !skuId) continue;
    addCategory(byId, skuId, category);
    const prev = titles.get(skuId);
    if (!prev || skuName.length > prev.length || (skuName.length === prev.length && skuName < prev))
      titles.set(skuId, skuName);
  }
  return [...byId].flatMap(([skuId, category]) =>
    category ? [{ profileId, skuId, skuName: titles.get(skuId)!, category, byName: true }] : []
  );
}
