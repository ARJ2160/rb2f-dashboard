/**
 * Pure helpers for the GCS warehouse layout (no I/O — unit-tested).
 *
 *   <bucket>/<brand>/<marketplace>/<report folder>/<file>.csv
 *   e.g. rb2f-warehouse-dropzone/eatopia/amazon/campaign_mapper/eatopia_campaign_mapper.csv
 *
 * Each brand folder becomes its own profile, `gcs_<brand>`, so warehouse data
 * never mixes with manually uploaded profiles.
 */

import type { Marketplace } from '@dash/shared';
import { env } from '#api/config/env';

import { GCS_PROFILE_PREFIX, profileIdForBrand } from '#api/ingestion/profiles';
import type { ObjectMeta } from '#api/ingestion/file-order';

export { GCS_PROFILE_PREFIX, isGcsProfile, profileIdForBrand } from '#api/ingestion/profiles';
export { blinkitSyncOrder, relativeName, syncOrder, type ObjectMeta } from '#api/ingestion/file-order';

export interface BrandFolder {
  /** Clean id used in URLs and the API ("milkitbaby"). */
  brand: string;
  /** Folder name exactly as in the bucket — may carry stray spaces (" milkitbaby"). */
  folder: string;
  profileId: string;
}

/** Brand folder name → URL-safe brand id ('' when nothing usable is left). */
export function brandSlug(folder: string): string {
  return folder
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64 - GCS_PROFILE_PREFIX.length);
}

/**
 * Top-level bucket prefixes ("eatopia/", " milkitbaby/", "_tmp/") → brand folders.
 * Folders starting with "_" or "." are internal (e.g. `_tmp/`) and ignored.
 */
export function brandFoldersFromPrefixes(prefixes: string[]): BrandFolder[] {
  const out = new Map<string, BrandFolder>();
  for (const p of prefixes) {
    const folder = p.replace(/\/$/, '');
    const trimmed = folder.trim();
    if (!trimmed || trimmed.startsWith('_') || trimmed.startsWith('.')) continue;
    const brand = brandSlug(folder);
    if (!brand || out.has(brand)) continue;
    out.set(brand, { brand, folder, profileId: profileIdForBrand(brand) });
  }
  return [...out.values()].sort((a, b) => a.brand.localeCompare(b.brand));
}

/** `<folder>/<marketplace>/` — the prefix whose files are synced for a brand. */
export const marketplacePrefix = (folder: string, marketplace: string) => `${folder}/${marketplace}/`;

const SPREADSHEET = /\.(csv|xlsx|xls)$/i;

/** Files under the marketplace prefix that the upload pipeline can read. */
export function ingestableObjects<T extends ObjectMeta>(objects: T[], prefix: string): T[] {
  return objects.filter(
    (o) => o.name.startsWith(prefix) && !o.name.endsWith('/') && SPREADSHEET.test(o.name) && o.size > 0
  );
}

// ── Marketplaces ──────────────────────────────────────────────────────

export { MARKETPLACES, type Marketplace } from '@dash/shared';

/**
 * Bucket folder (under each brand) for a marketplace. Upload and sync MUST agree
 * on this, so both resolve the folder through here. Every marketplace id equals
 * its folder by default, except Swiggy Instamart: its id is `swiggy_instamart`
 * but its bucket folder is `instamart` (GCS_SWIGGY_FOLDER).
 */
export function marketplaceFolder(m: Marketplace): string {
  if (m === 'blinkit') return env.GCS_BLINKIT_FOLDER;
  if (m === 'swiggy_instamart') return env.GCS_SWIGGY_FOLDER;
  if (m === 'zepto') return env.GCS_ZEPTO_FOLDER;
  if (m === 'flipkart') return env.GCS_FLIPKART_FOLDER;
  if (m === 'myntra') return env.GCS_MYNTRA_FOLDER;
  if (m === 'nykaa') return env.GCS_NYKAA_FOLDER;
  if (m === 'firstcry') return env.GCS_FIRSTCRY_FOLDER;
  if (m === 'meesho') return env.GCS_MEESHO_FOLDER;
  return env.GCS_MARKETPLACE_FOLDER; // amazon
}
