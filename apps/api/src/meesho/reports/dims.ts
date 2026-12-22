import { dimensionLoader } from '../../marketplace/dimensions';
import { meeshoItems } from './sources';
import { q } from '../../blinkit/reports/queries';
export const canonCat = (s: string): string => s.trim().toUpperCase() || 'UNMAPPED';
export interface SkuDim {
  sku: string;
  name: string;
  category: string;
  mapped: boolean;
}
export interface Dims {
  skus: Map<string, SkuDim>;
  categories: string[];
  states: string[];
}
export const { get: getMeDims, invalidate: invalidateMeDims } = dimensionLoader(build);

async function build(profileId: string): Promise<Dims> {
  const [items, states] = await Promise.all([
    q<{ sku: string; title: string; category: string }>(`select sku,title,category from ${meeshoItems} m`, [
      profileId,
    ]),
    q<{ state: string }>(
      `select distinct state from me_daily_sku_sales where profile_id=$1 and state <> '' order by state`,
      [profileId]
    ),
  ]);
  const skus = new Map<string, SkuDim>();
  const categories = new Set<string>();
  for (const r of items) {
    const category = canonCat(r.category);
    const mapped = category !== 'UNMAPPED';
    if (mapped) categories.add(category);
    skus.set(r.sku, { sku: r.sku, name: r.title || r.sku, category, mapped });
  }
  return { skus, categories: [...categories].sort(), states: states.map((r) => r.state) };
}
