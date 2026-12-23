export interface ObjectMeta {
  name: string;
  generation: string;
  size: number;
  updated: string;
}

/**
 * Name handed to the ingest pipeline: the path below the marketplace folder,
 * e.g. `campaign_mapper/eatopia_campaign_mapper.csv`. Keeping the report folder
 * in the name lets the filename fallback of report detection use it.
 */
export const relativeName = (objectName: string, prefix: string) => objectName.slice(prefix.length);

/**
 * Ingest order: mapper files first (categories exist before campaign filters
 * are rebuilt), then the campaign export (it says which campaigns are SP / SB
 * / SD — the other ad exports don't), then the Business Report (its titles
 * identify SB advertised products), then everything else; within a group
 * oldest → newest so a newer export of the same dates replaces an older one,
 * exactly like uploading them in that order.
 */
export function syncOrder<T extends ObjectMeta>(objects: T[], prefix: string): T[] {
  const rank = (o: T) => {
    const folder = (relativeName(o.name, prefix).split('/')[0] ?? '').toLowerCase();
    if (folder.includes('mapper')) return 0;
    if (folder === 'campaign' || folder === 'campaigns') return 1;
    // Business Report titles help match SB advertised rows (no product ID) to ASINs.
    if (folder.includes('seller_central') || folder.includes('business')) return 2;
    return 3;
  };
  return [...objects].sort(
    (a, b) => rank(a) - rank(b) || a.updated.localeCompare(b.updated) || a.name.localeCompare(b.name)
  );
}

/**
 * Blinkit ingest order: mappers first (SKU / campaign → category, city), then
 * ads, sales and inventory snapshots; oldest → newest inside each group so a
 * newer export of the same dates (or the same snapshot day) wins.
 */
export function blinkitSyncOrder<T extends ObjectMeta>(objects: T[], prefix: string): T[] {
  const rank = (o: T) => {
    const rel = relativeName(o.name, prefix).toLowerCase();
    if (rel.includes('mapper')) return 0;
    if (/(^|\/)ads?\/|advert|listing|recommendation|campaign/.test(rel)) return 1;
    if (/(^|\/)sales\/|sales/.test(rel)) return 2;
    if (/inventory|stock|soh/.test(rel)) return 3;
    return 4;
  };
  return [...objects].sort(
    (a, b) => rank(a) - rank(b) || a.updated.localeCompare(b.updated) || a.name.localeCompare(b.name)
  );
}
