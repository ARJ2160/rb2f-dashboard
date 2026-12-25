import { normKey } from '@dash/shared/blinkit';
import { zpCity, type ZpChannel, type ZpReportType } from '@dash/shared/zepto';
import { inferDateOrder, num, str, toISODate } from '#api/ingestion/clean';
import { parseSkuNames } from './sku-names';
import type { Sheet } from './sheet-reader';
import type {
  zpAdCampaign,
  zpAdCity,
  zpAdKeyword,
  zpAdProduct,
  zpCampaignMap,
  zpInventory,
  zpSales,
  zpSkuMap,
  zpSkuNameMap,
} from './schema';

// ── Detection (column-based; returns the KIND — channel is resolved separately) ──

export function detectZepto(s: Sheet): ZpReportType {
  const h = new Set(s.headers);
  const has = (...c: string[]) => c.every((x) => h.has(x));
  const any = (...c: string[]) => c.some((x) => h.has(x));

  if (has('sales date', 'sku id') && any('gmv', 'quantity')) return 'zp_sales';
  if (has('sku code', 'units') && h.has('sku sub category')) return 'zp_inventory';
  if (h.has('keywordname')) return 'zp_keyword';
  if (has('productid', 'productname')) return 'zp_product';
  if (has('campaignname', 'campaigntype')) return 'zp_campaign';
  if (any('cityname', 'city name', 'city') && has('spend', 'revenue', 'impressions')) return 'zp_city';
  if (any('sales date', 'gmv', 'quantity', 'units', 'productid', 'impressions', 'spend', 'revenue', 'orders', 'clicks', 'atc'))
    return 'unknown';
  if (h.has('pvid sku id')) return 'zp_sku_mapper';
  // Campaign → Category sheet. Header spelling varies ("Campaign Name", "Campaign", "CampaignName").
  if (h.has('category') && any(...CAMPAIGN_HEADERS)) return 'zp_campaign_mapper';
  // A mapper can identify products by name alone.
  if (any(...SKU_CATEGORY_HEADERS) && any(...SKU_ID_HEADERS, 'sku name', 'productname') && !any(...CAMPAIGN_HEADERS))
    return 'zp_sku_mapper';
  return 'unknown';
}

const CAMPAIGN_HEADERS = ['campaign name', 'campaign', 'campaignname'];

/** The campaign column that belongs to the Category column: the one right before it when its header names a
 *  campaign (client mappers carry other campaign lists, e.g. CampaignName → SKU Name, in other columns). */
function campaignMapperCols(s: Sheet) {
  const cat = s.headers.indexOf('category');
  const left = s.headers[cat - 1];
  const name = cat > 0 && left && CAMPAIGN_HEADERS.includes(left) ? cat - 1 : colOf(s, ...CAMPAIGN_HEADERS);
  return { name, cat };
}

// ── Channel resolution ───────────────────────────────────────────────

export function channelFromName(fileName: string, sheetName: string): ZpChannel | null {
  const n = ` ${normKey(`${fileName} ${sheetName}`)} `;
  if (/ sd /.test(n) || /sponsored display/.test(n) || / pda /.test(n)) return 'sd';
  if (/ sb /.test(n) || /sponsored brand/.test(n)) return 'sb';
  if (/ sp /.test(n) || /sponsored product/.test(n)) return 'sp';
  return null;
}

export function channelFromCampaignType(ct: string): ZpChannel | null {
  const k = normKey(ct);
  if (!k) return null;
  if (k.includes('banner') || k.includes('display')) return 'sd';
  if (k === 'pca' || k.includes('brand')) return 'sb';
  if (k.includes('auction') || k.includes('auto') || k.includes('product') || k.includes('up sell'))
    return 'sp';
  return null;
}

// ── column helpers ───────────────────────────────────────────────────

export const colOf = (s: Sheet, ...names: string[]) => {
  for (const n of names) {
    const i = s.headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
};
export const cell = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined);
const cityOf = (v: unknown) => str(v).replace(/\s+/g, ' ') || 'Unknown';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Sales ────────────────────────────────────────────────────────────

export type SalesRow = typeof zpSales.$inferInsert;

export function parseSales(s: Sheet, profileId: string) {
  const c = {
    date: colOf(s, 'sales date'),
    sku: colOf(s, 'sku id'),
    name: colOf(s, 'sku name'),
    city: colOf(s, 'city'),
    brand: colOf(s, 'brand name'),
    mfgId: colOf(s, 'manufacturer id'),
    mfgName: colOf(s, 'manufacturer name'),
    cat: colOf(s, 'sku category'),
    qty: colOf(s, 'quantity'),
    gmv: colOf(s, 'gmv'),
  };
  const order = inferDateOrder(
    s.rows.map((r) => cell(r, c.date)),
    s.fileName
  );
  const by = new Map<string, SalesRow>();
  let bad = 0;
  for (const r of s.rows) {
    const date = toISODate(cell(r, c.date), order);
    const skuId = str(cell(r, c.sku));
    if (!date || !skuId) {
      bad++;
      continue;
    }
    const city = cityOf(cell(r, c.city));
    const key = `${date}\u0001${city}\u0001${skuId}`;
    let row = by.get(key);
    if (!row) {
      row = {
        profileId,
        date,
        city,
        skuId,
        skuName: str(cell(r, c.name)),
        brand: str(cell(r, c.brand)),
        manufacturerId: str(cell(r, c.mfgId)),
        manufacturerName: str(cell(r, c.mfgName)),
        reportCategory: str(cell(r, c.cat)),
        units: 0,
        gmv: 0,
      };
      by.set(key, row);
    }
    row.units = (row.units ?? 0) + num(cell(r, c.qty));
    row.gmv = (row.gmv ?? 0) + num(cell(r, c.gmv));
  }
  const records = [...by.values()];
  const dates = [...new Set(records.map((r) => r.date))].sort();
  const warnings = bad ? [`${bad} row(s) without a valid Sales Date / SKU ID skipped.`] : [];
  return { records, dates, warnings };
}

// ── Inventory ────────────────────────────────────────────────────────

export type InvRow = typeof zpInventory.$inferInsert;

export function parseInventory(s: Sheet, profileId: string, snapshot: string) {
  const c = {
    city: colOf(s, 'city'),
    code: colOf(s, 'sku code'),
    ean: colOf(s, 'ean'),
    name: colOf(s, 'sku name'),
    cat: colOf(s, 'sku category'),
    sub: colOf(s, 'sku sub category'),
    brand: colOf(s, 'brand name'),
    mfgName: colOf(s, 'manufacturer name'),
    mfgId: colOf(s, 'manufacturer id'),
    units: colOf(s, 'units'),
  };
  const by = new Map<string, InvRow>();
  let bad = 0;
  for (const r of s.rows) {
    const skuCode = str(cell(r, c.code));
    const city = cityOf(cell(r, c.city));
    if (!skuCode) {
      bad++;
      continue;
    }
    const key = `${city}\u0001${skuCode}`;
    let row = by.get(key);
    if (!row) {
      row = {
        profileId,
        snapshotDate: snapshot,
        city,
        skuCode,
        ean: str(cell(r, c.ean)),
        skuName: str(cell(r, c.name)),
        reportCategory: str(cell(r, c.cat)),
        subCategory: str(cell(r, c.sub)),
        brand: str(cell(r, c.brand)),
        manufacturerName: str(cell(r, c.mfgName)),
        manufacturerId: str(cell(r, c.mfgId)),
        units: 0,
      };
      by.set(key, row);
    }
    row.units = (row.units ?? 0) + num(cell(r, c.units));
  }
  const records = [...by.values()];
  const warnings = bad ? [`${bad} inventory row(s) without a SKU Code skipped.`] : [];
  return { records, warnings };
}

// ── Ad reports (campaign / keyword / product) ────────────────────────

const adCols = (s: Sheet) => ({
  spend: colOf(s, 'spend'),
  asales: colOf(s, 'revenue'),
  aunits: colOf(s, 'orders'),
  atc: colOf(s, 'atc'),
  clicks: colOf(s, 'clicks'),
  impr: colOf(s, 'impressions'),
  same: colOf(s, 'same skus'),
  other: colOf(s, 'other skus'),
});
const adMetrics = (r: unknown[], c: ReturnType<typeof adCols>) => ({
  spend: num(cell(r, c.spend)),
  asales: num(cell(r, c.asales)),
  aunits: num(cell(r, c.aunits)),
  atc: num(cell(r, c.atc)),
  clicks: num(cell(r, c.clicks)),
  impressions: num(cell(r, c.impr)),
  sameSkus: num(cell(r, c.same)),
  otherSkus: num(cell(r, c.other)),
});

type AdMetrics = ReturnType<typeof adMetrics>;
/** Two rows with the same key (same day, same campaign / keyword / product) are summed, never overwritten. */
function addMetrics(into: Partial<AdMetrics>, m: AdMetrics) {
  for (const k of Object.keys(m) as (keyof AdMetrics)[]) into[k] = (into[k] ?? 0) + m[k];
}
const isBlankRow = (r: unknown[]) => r.every((v) => v == null || String(v).trim() === '');
/** Per-row date reader for a dated ad export (`Date` column), or undefined for a period total. */
export type RowDate = ((r: unknown[]) => string | null) | undefined;

export type CityAdRow = typeof zpAdCity.$inferInsert;
export type CampRow = typeof zpAdCampaign.$inferInsert;
export type KwRow = typeof zpAdKeyword.$inferInsert;
export type ProdRow = typeof zpAdProduct.$inferInsert;

/** A city report has no SKU or campaign ID. Combine duplicate cities within a day or export window. */
export function parseCityAds(
  s: Sheet,
  profileId: string,
  channel: ZpChannel,
  from: string,
  to: string,
  dateOf?: RowDate
): { records: CityAdRow[]; warnings: string[] } {
  const a = adCols(s);
  const cityCol = colOf(s, 'cityname', 'city name', 'city');
  const by = new Map<string, CityAdRow>();
  let missingCity = 0;
  let badDate = 0;
  for (const r of s.rows) {
    if (isBlankRow(r)) continue;
    const name = str(cell(r, cityCol));
    if (!name) {
      missingCity++;
      continue;
    }
    const date = dateOf?.(r);
    if (dateOf && !date) {
      badDate++;
      continue;
    }
    const city = zpCity(name);
    const key = `${date ?? ''}\u0001${city.toLowerCase()}`;
    const previous = by.get(key);
    const metrics = adMetrics(r, a);
    if (previous) addMetrics(previous, metrics);
    else by.set(key, { profileId, periodFrom: date ?? from, periodTo: date ?? to, channel, city, ...metrics });
  }
  const warnings: string[] = [];
  if (missingCity) warnings.push(`${missingCity} city ad row(s) without a CityName skipped.`);
  if (badDate) warnings.push(`${badDate} city ad row(s) without a valid Date skipped.`);
  return { records: [...by.values()], warnings };
}

export function parseCampaign(
  s: Sheet,
  profileId: string,
  channel: ZpChannel,
  from: string,
  to: string,
  dateOf?: RowDate
): { records: CampRow[]; warnings: string[] } {
  const a = adCols(s);
  const c = {
    name: colOf(s, 'campaignname'),
    type: colOf(s, 'campaigntype'),
    status: colOf(s, 'status'),
    brandId: colOf(s, 'brandid'),
    brandName: colOf(s, 'brandname'),
    budget: colOf(s, 'daily budget'),
    reach: colOf(s, 'unique reach'),
    cons: colOf(s, 'unique considerations'),
  };
  const by = new Map<string, CampRow>();
  let bad = 0;
  let badDate = 0;
  for (const r of s.rows) {
    if (isBlankRow(r)) continue;
    const campaignName = str(cell(r, c.name));
    if (!campaignName) {
      bad++;
      continue;
    }
    const date = dateOf ? dateOf(r) : null;
    if (dateOf && !date) {
      badDate++;
      continue;
    }
    const key = `${date ?? ''}\u0001${campaignName}`;
    const prev = by.get(key);
    if (prev) {
      addMetrics(prev, adMetrics(r, a));
      continue;
    }
    by.set(key, {
      profileId,
      periodFrom: date ?? from,
      periodTo: date ?? to,
      channel,
      campaignName,
      campaignType: str(cell(r, c.type)),
      status: str(cell(r, c.status)),
      brandId: str(cell(r, c.brandId)),
      brandName: str(cell(r, c.brandName)),
      dailyBudget: num(cell(r, c.budget)),
      uniqueReach: num(cell(r, c.reach)),
      uniqueConsiderations: num(cell(r, c.cons)),
      ...adMetrics(r, a),
    });
  }
  const warnings = bad ? [`${bad} campaign row(s) without a CampaignName skipped.`] : [];
  if (badDate) warnings.push(`${badDate} campaign row(s) without a valid Date skipped.`);
  return { records: [...by.values()], warnings };
}

export function parseKeyword(
  s: Sheet,
  profileId: string,
  channel: ZpChannel,
  from: string,
  to: string,
  dateOf?: RowDate
): { records: KwRow[]; warnings: string[] } {
  const a = adCols(s);
  const c = {
    kw: colOf(s, 'keywordname'),
    match: colOf(s, 'keywordmatchtype'),
    cid: colOf(s, 'campaign id'),
    cname: colOf(s, 'campaign name'),
  };
  const by = new Map<string, KwRow>();
  let bad = 0;
  let badDate = 0;
  for (const r of s.rows) {
    if (isBlankRow(r)) continue;
    const keyword = str(cell(r, c.kw));
    const campaignId = str(cell(r, c.cid));
    const matchType = str(cell(r, c.match)).toLowerCase();
    if (!keyword) {
      bad++;
      continue;
    }
    const date = dateOf ? dateOf(r) : null;
    if (dateOf && !date) {
      badDate++;
      continue;
    }
    const key = `${date ?? ''}\u0001${campaignId}\u0001${keyword}\u0001${matchType}`;
    const prev = by.get(key);
    if (prev) {
      addMetrics(prev, adMetrics(r, a));
      continue;
    }
    by.set(key, {
      profileId,
      periodFrom: date ?? from,
      periodTo: date ?? to,
      channel,
      keyword,
      matchType,
      campaignId,
      campaignName: str(cell(r, c.cname)),
      ...adMetrics(r, a),
    });
  }
  const warnings = bad ? [`${bad} keyword row(s) without a KeywordName skipped.`] : [];
  if (badDate) warnings.push(`${badDate} keyword row(s) without a valid Date skipped.`);
  return { records: [...by.values()], warnings };
}

export function parseProduct(
  s: Sheet,
  profileId: string,
  channel: ZpChannel,
  from: string,
  to: string,
  dateOf?: RowDate
): { records: ProdRow[]; warnings: string[] } {
  const a = adCols(s);
  const c = {
    pid: colOf(s, 'productid'),
    pname: colOf(s, 'productname'),
    cat: colOf(s, 'category'),
    cid: colOf(s, 'campaign id'),
    cname: colOf(s, 'campaign name'),
  };
  const by = new Map<string, ProdRow>();
  let bad = 0;
  let badDate = 0;
  for (const r of s.rows) {
    if (isBlankRow(r)) continue;
    const productId = str(cell(r, c.pid));
    const campaignId = str(cell(r, c.cid));
    if (!productId) {
      bad++;
      continue;
    }
    const date = dateOf ? dateOf(r) : null;
    if (dateOf && !date) {
      badDate++;
      continue;
    }
    const key = `${date ?? ''}\u0001${campaignId}\u0001${productId}`;
    const prev = by.get(key);
    if (prev) {
      addMetrics(prev, adMetrics(r, a));
      continue;
    }
    by.set(key, {
      profileId,
      periodFrom: date ?? from,
      periodTo: date ?? to,
      channel,
      productId,
      productName: str(cell(r, c.pname)),
      reportCategory: str(cell(r, c.cat)),
      campaignId,
      campaignName: str(cell(r, c.cname)),
      ...adMetrics(r, a),
    });
  }
  const warnings = bad ? [`${bad} product row(s) without a ProductID skipped.`] : [];
  if (badDate) warnings.push(`${badDate} product row(s) without a valid Date skipped.`);
  return { records: [...by.values()], warnings };
}

// ── Mappers ──────────────────────────────────────────────────────────

type SkuMapRow = typeof zpSkuMap.$inferInsert;
export type CampMapRow = typeof zpCampaignMap.$inferInsert;

// Some mappers label the UUID column simply "SKU". Other sheets use that heading for short names.
const SKU_ID_HEADERS = ['pvid sku id', 'sku id', 'sku code', 'sku'];
const SKU_CATEGORY_HEADERS = ['category', 'sku category', 'product category'];

/** [first, last] column of the table holding column `i` — client mappers put several tables side by side,
 *  separated by blank header cells. */
function blockOf(headers: string[], i: number): [number, number] {
  let a = i,
    b = i;
  while (a > 0 && headers[a - 1]) a--;
  while (b < headers.length - 1 && headers[b + 1]) b++;
  return [a, b];
}

/**
 * SKU-ID → name / category. The SKU-ID column is whichever SKU-ID-like column actually holds Zepto UUIDs.
 * Category comes from a Category column in the same table, or else by looking the SKU's names up in the
 * sheet's other tables, where every Category column maps the names to its left (e.g. A–C: full name /
 * short name → Category, F–H: SKU Code → full name → short name, L–M: short name → Category).
 */
export function parseSkuMapper(s: Sheet, profileId: string): {
  records: SkuMapRow[];
  names: (typeof zpSkuNameMap.$inferInsert)[];
  warnings: string[];
} {
  if (!s.headers.includes('category')) {
    s = { ...s, headers: s.headers.map((h) => (SKU_CATEGORY_HEADERS.includes(h) ? 'category' : h)) };
  }
  // Count each candidate once. On ties, prefer explicit ID headers over a generic SKU column.
  let idCol = -1;
  let best = 0;
  for (const header of SKU_ID_HEADERS) {
    for (const [i, h] of s.headers.entries()) {
      if (h !== header) continue;
      const count = s.rows.filter((r) => UUID.test(str(cell(r, i)))).length;
      if (count > best) {
        best = count;
        idCol = i;
      }
    }
  }
  if (idCol < 0) return parseSkuNames(s, profileId);

  const [a, b] = blockOf(s.headers, idCol);
  const inBlock = (i: number) => i >= a && i <= b;
  const ownCat = s.headers.findIndex((h, i) => inBlock(i) && h === 'category');
  const nameCol = s.headers.findIndex((h, i) => inBlock(i) && h === 'sku name');
  // Other name columns of this table, short names (rightmost) first.
  const nameCols: number[] = [];
  for (let i = b; i >= a; i--) if (i !== idCol && i !== ownCat && s.headers[i]) nameCols.push(i);

  const dict = new Map<string, string>();
  s.headers.forEach((h, ci) => {
    if (h !== 'category' || inBlock(ci)) return;
    const [ba] = blockOf(s.headers, ci);
    for (const r of s.rows) {
      const cat = str(cell(r, ci));
      if (!cat) continue;
      for (let k = ba; k < ci; k++) {
        const key = normKey(str(cell(r, k)));
        if (key && !dict.has(key)) dict.set(key, cat);
      }
    }
  });

  const by = new Map<string, SkuMapRow>();
  let noCat = 0;
  for (const r of s.rows) {
    const skuId = str(cell(r, idCol));
    if (!UUID.test(skuId) || by.has(skuId)) continue;
    let category = ownCat >= 0 ? str(cell(r, ownCat)) : '';
    for (const k of nameCols) {
      if (category) break;
      category = dict.get(normKey(str(cell(r, k)))) ?? '';
    }
    if (!category) noCat++;
    by.set(skuId, { profileId, skuId, skuName: str(cell(r, nameCol >= 0 ? nameCol : (nameCols[0] ?? -1))), category });
  }
  const warnings = by.size ? [] : ['No SKU-ID rows found in the SKU mapper.'];
  if (noCat) warnings.push(`${noCat} SKU(s) in the mapper have no category that could be resolved.`);
  return { records: [...by.values()], names: [], warnings };
}

export function parseCampaignMapper(
  s: Sheet,
  profileId: string
): { records: CampMapRow[]; warnings: string[] } {
  const c = campaignMapperCols(s);
  const by = new Map<string, CampMapRow>();
  for (const r of s.rows) {
    const campaignName = str(cell(r, c.name));
    const category = str(cell(r, c.cat));
    if (!campaignName || !category || by.has(campaignName)) continue;
    by.set(campaignName, { profileId, campaignName, category });
  }
  const warnings = by.size ? [] : ['No Campaign Name rows found in the campaign mapper.'];
  return { records: [...by.values()], warnings };
}
