/**
 * GCS warehouse ingest: upload report files to the correct bucket path.
 *
 * Object name pattern:
 *   <brand>/<marketplace>/<report folder>/<filename>
 *   e.g. eatopia/amazon/seller_central/BR_2026-10-01.csv
 *        eatopia/blinkit/total_sales/eatopia_total_sales_20261001_20261027.csv
 *
 * After uploading, callers can trigger a GCS sync so the data appears in the
 * dashboard immediately.
 */

import { env } from '../config/env';
import { detectReport } from '../blinkit/ingestion/detect-report';
import { readBlinkitWorkbook } from '../blinkit/ingestion/sheet-reader';
import { GcsClient, GcsError, READ_WRITE_SCOPE } from './gcs-client';
import { toUtf8Csv } from './warehouse';
import { marketplaceFolder, type Marketplace } from './paths';

// ── Report type registry ──────────────────────────────────────────────────────

export interface ReportType {
  id: string;
  label: string;
  /** Sub-folder under <brand>/<marketplace>/  */
  folder: string;
  marketplace: Marketplace;
  hint?: string;
}

export const AMAZON_REPORT_TYPES: readonly ReportType[] = [
  {
    id: 'seller_central',
    label: 'Business Report (Seller Central)',
    folder: 'seller_central',
    marketplace: 'amazon',
    hint: 'Daily sales by ASIN from the Seller Central Business Report',
  },
  {
    id: 'vendor_central',
    label: 'Vendor Central Sales',
    folder: 'vendor_central',
    marketplace: 'amazon',
    hint: 'Vendor Central ordered / shipped revenue & units (stored as source = vendor)',
  },
  {
    id: 'campaign',
    label: 'Ads Campaign (SP / SB / SD)',
    folder: 'campaign',
    marketplace: 'amazon',
    hint: 'Daily or hourly campaign-level ad metrics',
  },
  {
    id: 'advertised',
    label: 'Advertised Product / SB Attributed Purchases',
    folder: 'advertised',
    marketplace: 'amazon',
    hint: 'SP & SD Advertised Product reports; SB Attributed Purchases',
  },
  {
    id: 'str',
    label: 'Search Terms (SP / SB / SD)',
    folder: 'str',
    marketplace: 'amazon',
    hint: 'Customer search term and targeting reports',
  },
  {
    id: 'placement',
    label: 'Placements (SP / SB)',
    folder: 'placement',
    marketplace: 'amazon',
    hint: 'Top-of-search, rest-of-search, PDP placement metrics',
  },
  {
    id: 'asin_mapper',
    label: 'ASIN Mapper',
    folder: 'asin_mapper',
    marketplace: 'amazon',
    hint: 'Maps ASIN → Category, Brand, Selling Price, Title',
  },
  {
    id: 'campaign_mapper',
    label: 'Campaign Mapper',
    folder: 'campaign_mapper',
    marketplace: 'amazon',
    hint: 'Maps Campaign Name → Category, Type, Targeting, Branded flag',
  },
  {
    id: 'sqp',
    label: 'Search Query Performance',
    folder: 'sqp',
    marketplace: 'amazon',
    hint: 'Brand analytics search query performance report',
  },
  {
    id: 'pi_sales',
    label: 'Amazon Pi — Sales by City',
    folder: 'pi_sales',
    marketplace: 'amazon',
    hint: 'ASIN × day × city sales + indexed glance views (becomes the sole sales source)',
  },
  {
    id: 'search_rank',
    label: 'Amazon Pi — Search Rank',
    folder: 'search_rank',
    marketplace: 'amazon',
    hint: 'Monthly organic search rank per ASIN',
  },
  {
    id: 'gv',
    label: 'Amazon Pi — Glance Views (ASIN)',
    folder: 'gv',
    marketplace: 'amazon',
    hint: 'Daily indexed glance views per ASIN',
  },
  {
    id: 'keyword_sov',
    label: 'Amazon Pi — Keyword SOV',
    folder: 'keyword_sov',
    marketplace: 'amazon',
    hint: 'Keyword share of voice / CTR / CPC / ACoS (7 / 15 / 30 day)',
  },
  {
    id: 'sc_ledger',
    label: 'Seller Central — Inventory Ledger',
    folder: 'sc_ledger',
    marketplace: 'amazon',
    hint: 'FBA Inventory Ledger (Summary or Detailed view)',
  },
  {
    id: 'fba_inventory',
    label: 'Seller Central — FBA Inventory',
    folder: 'fba_inventory',
    marketplace: 'amazon',
    hint: 'FBA Inventory snapshot — available, inbound, ageing, sales T7/T30',
  },
  {
    id: 'sc_shipments',
    label: 'Seller Central — Shipments',
    folder: 'sc_shipments',
    marketplace: 'amazon',
    hint: 'FBA shipments list / shipment contents',
  },
  {
    id: 'vc_po',
    label: 'Vendor Central — PO Export',
    folder: 'vc_po',
    marketplace: 'amazon',
    hint: 'Purchase order items export',
  },
  {
    id: 'vc_inventory',
    label: 'Vendor Central — Inventory',
    folder: 'vc_inventory',
    marketplace: 'amazon',
    hint: 'Retail Analytics inventory (Sellable On Hand Units)',
  },
];

export const BLINKIT_REPORT_TYPES: readonly ReportType[] = [
  {
    id: 'total_sales',
    label: 'Sales (Total Sales)',
    folder: 'total_sales',
    marketplace: 'blinkit',
    hint: 'Order-level sales export (Sales Summary)',
  },
  {
    id: 'ads',
    label: 'Ads Data',
    folder: 'ads',
    marketplace: 'blinkit',
    hint: 'Blinkit ads export — Product Listing / Recommendation / Banner (classified from columns on sync)',
  },
  {
    id: 'product_listing',
    label: 'Ads — Product Listing (PL)',
    folder: 'ads_sales/product_listing',
    marketplace: 'blinkit',
    hint: 'Keyword-targeted ad campaign daily report',
  },
  {
    id: 'product_recommendation',
    label: 'Ads — Product Recommendation (PR)',
    folder: 'ads_sales/product_recommendation',
    marketplace: 'blinkit',
    hint: 'Product recommendation ad campaign daily report',
  },
  {
    id: 'banner_listing',
    label: 'Ads — Banner Listing (BL)',
    folder: 'ads_sales/banner_listing',
    marketplace: 'blinkit',
    hint: 'Banner listing ad campaign daily report',
  },
  {
    id: 'inventory',
    label: 'Inventory (Stock on Hand)',
    folder: 'inventory',
    marketplace: 'blinkit',
    hint: 'Daily SOH dump — InventoryData file from Blinkit portal',
  },
  {
    id: 'sku_mapper',
    label: 'SKU Mapper',
    folder: 'sku_mapper',
    marketplace: 'blinkit',
    hint: 'Maps Blinkit Item ID → SKU, Category, Price',
  },
  {
    id: 'campaign_mapper',
    label: 'Campaign Mapper',
    folder: 'campaign_mapper',
    marketplace: 'blinkit',
    hint: 'Maps Campaign Name/ID → Category, SKU, City',
  },
];

export const SWIGGY_INSTAMART_REPORT_TYPES: readonly ReportType[] = [
  {
    id: 'sales',
    label: 'Sales',
    folder: 'sales',
    marketplace: 'swiggy_instamart',
    hint: 'Instamart sales export (ORDERED_DATE, CITY, STORE_ID, ITEM_CODE, UNITS_SOLD, GMV)',
  },
  {
    id: 'ads',
    label: 'Ads',
    folder: 'ads',
    marketplace: 'swiggy_instamart',
    hint: 'Instamart ads export (METRICS_DATE, CAMPAIGN_ID, AD_PROPERTY, KEYWORD, CITY, TOTAL_BUDGET_BURNT …)',
  },
  {
    id: 'inventory',
    label: 'Inventory',
    folder: 'inventory',
    marketplace: 'swiggy_instamart',
    hint: 'Daily stock-on-hand export — not read yet (no sample so far); files are kept in the bucket',
  },
  {
    id: 'sku_mapper',
    label: 'SKU Mapper',
    folder: 'sku_mapper',
    marketplace: 'swiggy_instamart',
    hint: 'Item Code → SKU / Category, plus product and campaign names → SKU',
  },
];

export const ZEPTO_REPORT_TYPES: readonly ReportType[] = [
  {
    id: 'sales',
    label: 'Total Sales',
    folder: 'sales',
    marketplace: 'zepto',
    hint: 'SALES_OVERVIEW — day × city × SKU (GMV, Quantity)',
  },
  {
    id: 'sp_campaign',
    label: 'SP Campaign',
    folder: 'sp_campaign',
    marketplace: 'zepto',
    hint: 'Sponsored Product campaign report',
  },
  {
    id: 'sb_campaign',
    label: 'SB Campaign',
    folder: 'sb_campaign',
    marketplace: 'zepto',
    hint: 'Sponsored Brand campaign report',
  },
  {
    id: 'sd_campaign',
    label: 'SD Campaign',
    folder: 'sd_campaign',
    marketplace: 'zepto',
    hint: 'Sponsored Display campaign report',
  },
  {
    id: 'sp_keyword',
    label: 'SP Keyword',
    folder: 'sp_keyword',
    marketplace: 'zepto',
    hint: 'Sponsored Product keyword report',
  },
  {
    id: 'sb_keyword',
    label: 'SB Keyword',
    folder: 'sb_keyword',
    marketplace: 'zepto',
    hint: 'Sponsored Brand keyword report',
  },
  {
    id: 'sp_city',
    label: 'SP City Ads',
    folder: 'sponsored_products/city',
    marketplace: 'zepto',
    hint: 'Sponsored Product ads by city',
  },
  {
    id: 'sb_city',
    label: 'SB City Ads',
    folder: 'sponsored_brands/city',
    marketplace: 'zepto',
    hint: 'Sponsored Brand ads by city',
  },
  {
    id: 'sp_product',
    label: 'SP Product',
    folder: 'sp_product',
    marketplace: 'zepto',
    hint: 'Sponsored Product product (SKU) report',
  },
  {
    id: 'sb_product',
    label: 'SB Product',
    folder: 'sb_product',
    marketplace: 'zepto',
    hint: 'Sponsored Brand product (SKU) report',
  },
  {
    id: 'sd_product',
    label: 'SD Product',
    folder: 'sd_product',
    marketplace: 'zepto',
    hint: 'Sponsored Display product (SKU) report',
  },
  {
    id: 'inventory',
    label: 'Inventory',
    folder: 'inventory',
    marketplace: 'zepto',
    hint: 'City × SKU stock snapshot',
  },
  {
    id: 'sku_mapper',
    label: 'SKU Mapper',
    folder: 'sku_mapper',
    marketplace: 'zepto',
    hint: 'Maps SKU ID (PVID), SKU Code, SKU Name, SKU or ProductName to Category',
  },
  {
    id: 'campaign_mapper',
    label: 'Campaign Mapper',
    folder: 'campaign_mapper',
    marketplace: 'zepto',
    hint: 'Maps Campaign Name → Category',
  },
];

export const FLIPKART_REPORT_TYPES: readonly ReportType[] = [
  { id: 'traffic', label: 'Traffic / Total Sales', folder: 'traffic', marketplace: 'flipkart', hint: 'FSN × day gross revenue, units, ads+organic impressions & clicks' },
  { id: 'earn_more', label: 'Earn More (returns / net)', folder: 'earn_more', marketplace: 'flipkart', hint: 'Returns, cancellations, net revenue & units per FSN × day' },
  { id: 'campaign', label: 'Campaign', folder: 'campaign', marketplace: 'flipkart', hint: 'Campaign-level ad metrics (summary window)' },
  { id: 'consolidated_fsn', label: 'Consolidated FSN', folder: 'consolidated_fsn', marketplace: 'flipkart', hint: 'Advertised FSN (= ASIN-level) ad metrics' },
  { id: 'placement', label: 'Placement Performance', folder: 'placement', marketplace: 'flipkart', hint: 'Placement performance' },
  { id: 'search_term', label: 'Search Term', folder: 'search_term', marketplace: 'flipkart', hint: 'Customer search term report' },
  { id: 'keyword', label: 'Keyword', folder: 'keyword', marketplace: 'flipkart', hint: 'Keyword report' },
  { id: 'fsn_mapper', label: 'FSN Mapper', folder: 'fsn_mapper', marketplace: 'flipkart', hint: 'FSN → Category, Title, Selling Price' },
  { id: 'campaign_mapper', label: 'Campaign Mapper', folder: 'campaign_mapper', marketplace: 'flipkart', hint: 'Campaign → Category' },
];

export const MYNTRA_REPORT_TYPES: readonly ReportType[] = [
  { id: 'total_sales', label: 'Total Sales', folder: 'total_sales', marketplace: 'myntra', hint: 'Dated style sales or state totals for the selected period' },
  { id: 'campaign', label: 'Campaign', folder: 'campaign', marketplace: 'myntra', hint: 'Campaign-level ad metrics' },
  { id: 'product', label: 'Product', folder: 'product', marketplace: 'myntra', hint: 'Advertised Style (ASIN-level)' },
  { id: 'placement', label: 'Placement', folder: 'placement', marketplace: 'myntra', hint: 'Placement report' },
  { id: 'search_term', label: 'Keyword Targeting Search Term', folder: 'search_term', marketplace: 'myntra', hint: 'Keyword-targeting search term report' },
  { id: 'targeting', label: 'Product Targeting', folder: 'targeting', marketplace: 'myntra', hint: 'Performance by targeted product' },
  { id: 'top_search_terms', label: 'Top Search Terms', folder: 'top_search_terms', marketplace: 'myntra', hint: 'Platform demand / SOV' },
  { id: 'style_mapper', label: 'Style Mapper', folder: 'style_mapper', marketplace: 'myntra', hint: 'Style ID and Category or Article Type. Include Seller SKU Code to match size variants.' },
  { id: 'campaign_mapper', label: 'Campaign Mapper', folder: 'campaign_mapper', marketplace: 'myntra', hint: 'Campaign → Category' },
];

export const NYKAA_REPORT_TYPES: readonly ReportType[] = [
  { id: 'mis', label: 'MIS (Fashion)', folder: 'mis', marketplace: 'nykaa', hint: 'Sales from Nykaa Fashion MIS (source = mis)' },
  { id: 'sales_report', label: 'Sales Report (Seller)', folder: 'sales_report', marketplace: 'nykaa', hint: 'Sales from the Seller Portal (source = seller)' },
  { id: 'ad_report', label: 'Ad Report', folder: 'ad_report', marketplace: 'nykaa', hint: 'Campaign-level ad metrics' },
  { id: 'sku_report', label: 'SKU Report', folder: 'sku_report', marketplace: 'nykaa', hint: 'Advertised SKU (ASIN-level)' },
  { id: 'placement', label: 'Placement', folder: 'placement', marketplace: 'nykaa', hint: 'Placement report' },
  { id: 'sku_sov', label: 'SKU SOV', folder: 'sku_sov', marketplace: 'nykaa', hint: 'Share of voice per SKU' },
  { id: 'sku_mapper', label: 'SKU Mapper', folder: 'sku_mapper', marketplace: 'nykaa', hint: 'Marketplace SKU Code or SKU and Category. SKU Name and Selling Price are optional.' },
  { id: 'campaign_mapper', label: 'Campaign Mapper', folder: 'campaign_mapper', marketplace: 'nykaa', hint: 'Campaign → Category' },
];

export const FIRSTCRY_REPORT_TYPES: readonly ReportType[] = [
  { id: 'sales', label: 'Sales Report', folder: 'sales', marketplace: 'firstcry', hint: 'SKU × day sales' },
  { id: 'perf_product', label: 'Performance Product', folder: 'perf_product', marketplace: 'firstcry', hint: 'Advertised SKU (ASIN-level)' },
  { id: 'perf_category', label: 'Performance Category', folder: 'perf_category', marketplace: 'firstcry', hint: 'Category-level ad metrics (pre-rolled)' },
  { id: 'perf_keyword', label: 'Performance Keyword', folder: 'perf_keyword', marketplace: 'firstcry', hint: 'Keyword ad metrics' },
  { id: 'sku_mapper', label: 'SKU Mapper', folder: 'sku_mapper', marketplace: 'firstcry', hint: 'Product ID or SKU and Category. Product Title and Selling Price are optional.' },
  { id: 'campaign_mapper', label: 'Campaign Mapper', folder: 'campaign_mapper', marketplace: 'firstcry', hint: 'Campaign → Category' },
];

export const MEESHO_REPORT_TYPES: readonly ReportType[] = [
  { id: 'br', label: 'Business Report', folder: 'br', marketplace: 'meesho', hint: 'Order Date, SKU, Quantity and supplier price or sales. Includes customer state, brand category and order status when present.' },
  { id: 'orders', label: 'Orders Report', folder: 'orders', marketplace: 'meesho', hint: 'Order status → net (delivered / returned / RTO / cancelled)' },
  { id: 'sku_mapper', label: 'SKU Mapper', folder: 'sku_mapper', marketplace: 'meesho', hint: 'Supplier SKU ID or SKU and Category. Product Name and Selling Price are optional.' },
];

export const ALL_REPORT_TYPES: readonly ReportType[] = [
  ...AMAZON_REPORT_TYPES,
  ...BLINKIT_REPORT_TYPES,
  ...SWIGGY_INSTAMART_REPORT_TYPES,
  ...ZEPTO_REPORT_TYPES,
  ...FLIPKART_REPORT_TYPES,
  ...MYNTRA_REPORT_TYPES,
  ...NYKAA_REPORT_TYPES,
  ...FIRSTCRY_REPORT_TYPES,
  ...MEESHO_REPORT_TYPES,
];

export function reportTypesForMarketplace(
  marketplace: Marketplace
): readonly ReportType[] {
  if (marketplace === 'blinkit') return BLINKIT_REPORT_TYPES;
  if (marketplace === 'swiggy_instamart') return SWIGGY_INSTAMART_REPORT_TYPES;
  if (marketplace === 'zepto') return ZEPTO_REPORT_TYPES;
  if (marketplace === 'flipkart') return FLIPKART_REPORT_TYPES;
  if (marketplace === 'myntra') return MYNTRA_REPORT_TYPES;
  if (marketplace === 'nykaa') return NYKAA_REPORT_TYPES;
  if (marketplace === 'firstcry') return FIRSTCRY_REPORT_TYPES;
  if (marketplace === 'meesho') return MEESHO_REPORT_TYPES;
  return AMAZON_REPORT_TYPES;
}

export function findReportType(
  marketplace: Marketplace,
  id: string
): ReportType | undefined {
  return reportTypesForMarketplace(marketplace).find((r) => r.id === id);
}

// ── Auto-detection (bulk ingest) ──────────────────────────────────────────────

// ── Content-type helper ───────────────────────────────────────────────────────

export function mimeForFilename(filename: string): string {
  const ext = filename.includes('.') ? '.' + filename.split('.').pop()!.toLowerCase() : '';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

// ── Filename normalisation ────────────────────────────────────────────────────

/**
 * Build the canonical GCS filename:
 *   <brand>_<reportTypeId>_<YYYYMMDD>_<YYYYMMDD><suffix>.<ext>
 *
 * `suffix` is used when multiple files share the same date range (e.g. "_2").
 */
export function buildFilename(
  brand: string,
  reportTypeId: string,
  startDate: string,
  endDate: string,
  originalName: string,
  suffix = ''
): string {
  const start = startDate.replace(/-/g, ''); // "2026-06-01" → "20260601"
  const end = endDate.replace(/-/g, '');
  const ext = originalName.includes('.') ? '.' + originalName.split('.').pop()!.toLowerCase() : '.csv';
  return `${brand}_${reportTypeId}_${start}_${end}${suffix}${ext}`;
}

/** YYYY-MM-DD validation — rejects obviously invalid dates. */
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return !isNaN(d.getTime());
}

// ── Blinkit ad sub-type routing ───────────────────────────────────────────────

/** Blinkit detectReport() result → the report-type id with the native `ads_sales/<sub>/` folder. */
const BK_AD_REPORT_FOR: Record<string, string> = {
  bk_ads_product_listing: 'product_listing',
  bk_ads_product_reco: 'product_recommendation',
  bk_ads_banner_listing: 'banner_listing',
};

/**
 * A generic Blinkit "ads" upload → the specific ad report type, so the file is
 * stored under its native folder `<brand>/blinkit/ads_sales/<sub>/` (and named
 * `<brand>_<sub>_…`), matching how the warehouse is organised. Decided by a
 * report-type token in the original file name first, then by the ad sheet(s)
 * detected from the columns. Returns null when the file is not a single ad
 * subtype (e.g. a combined workbook holding PL + PR + BL), so the caller keeps
 * the generic `ads` type and the sync still classifies each sheet by its columns.
 */
export function resolveBlinkitAdReportType(originalName: string, buffer: Buffer): string | null {
  const n = originalName.toLowerCase();
  if (n.includes('product_recommendation') || n.includes('product recommendation'))
    return 'product_recommendation';
  if (n.includes('banner_listing') || n.includes('banner listing') || n.includes('banner'))
    return 'banner_listing';
  if (n.includes('product_listing') || n.includes('product listing')) return 'product_listing';

  try {
    const { sheets } = readBlinkitWorkbook(toUtf8Csv(buffer), originalName);
    const found = new Set<string>();
    for (const s of sheets) {
      const id = BK_AD_REPORT_FOR[detectReport(s)];
      if (id) found.add(id);
    }
    if (found.size === 1) return [...found][0]!;
  } catch {
    /* unreadable here — let the sync detect it by columns after upload */
  }
  return null;
}

// ── Upload service ────────────────────────────────────────────────────────────

export interface IngestFileResult {
  filename: string;
  objectName: string;
  size: number;
  status: 'uploaded' | 'error';
  message?: string;
}

/** Build the GCS object name for a file: `<brand>/<marketplace>/<folder>/<filename>` */
export function objectName(brand: string, reportType: ReportType, filename: string): string {
  return `${brand}/${marketplaceFolder(reportType.marketplace)}/${reportType.folder}/${filename}`;
}

/** Upload an array of in-memory files (each already routed to its report type) to the warehouse bucket. */
export async function uploadFilesToGcs(
  brand: string,
  files: Array<{ reportType: ReportType; name: string; buffer: Buffer }>
): Promise<IngestFileResult[]> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;

  // Build a write-capable client. On Cloud Run the metadata-server token
  // picks up whatever IAM the service account has. Note: overwriting an existing
  // object (replace-by-date) needs storage.objects.delete, so the SA must have
  // Storage Object Admin, not just Storage Object Creator.
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  const results: IngestFileResult[] = [];
  for (const file of files) {
    const name = objectName(brand, file.reportType, file.name);
    try {
      const uploaded = await client.upload(name, file.buffer, mimeForFilename(file.name));
      results.push({ filename: file.name, objectName: name, size: uploaded.size, status: 'uploaded' });
    } catch (err) {
      results.push({
        filename: file.name,
        objectName: name,
        size: file.buffer.length,
        status: 'error',
        message: err instanceof GcsError ? err.message : 'Upload failed — please retry.',
      });
    }
  }
  return results;
}

// ── Bulk upload (mixed report types, one call) ────────────────────────────────

export interface BulkIngestItem {
  original: string;
  buffer: Buffer;
  marketplace: Marketplace;
  reportTypeId: string;
}

/**
 * Upload a batch of files whose report types differ — the daily workflow where
 * someone drops all ~14 advertising exports at once. Each file is renamed to
 * the canonical format and routed to its own folder; files sharing a report
 * type + date range get "_2", "_3" … suffixes so none collide.
 *
 * Returns per-file results plus the distinct marketplaces touched (so the
 * caller can trigger one sync per marketplace).
 */
export async function uploadBulkToGcs(
  brand: string,
  startDate: string,
  endDate: string,
  items: BulkIngestItem[]
): Promise<{
  results: IngestFileResult[];
  marketplaces: Array<Marketplace>;
}> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  // A generic Blinkit "ads" upload is filed into its exact native subfolder
  // (ads_sales/product_listing | product_recommendation | banner_listing) and
  // named to match, so uploads mirror how the warehouse bucket is organised.
  const resolvedItems: BulkIngestItem[] = items.map((it) =>
    it.marketplace === 'blinkit' && it.reportTypeId === 'ads'
      ? { ...it, reportTypeId: resolveBlinkitAdReportType(it.original, it.buffer) ?? it.reportTypeId }
      : it
  );

  // Count per (reportType) so we can add a suffix only when a type repeats.
  const typeCounts = new Map<string, number>();
  for (const it of resolvedItems) typeCounts.set(it.reportTypeId, (typeCounts.get(it.reportTypeId) ?? 0) + 1);
  const typeSeen = new Map<string, number>();

  const results: IngestFileResult[] = [];
  const marketplaces = new Set<Marketplace>();

  for (const it of resolvedItems) {
    const reportType = findReportType(it.marketplace, it.reportTypeId);
    if (!reportType) {
      results.push({
        filename: it.original,
        objectName: it.original,
        size: it.buffer.length,
        status: 'error',
        message: `Unknown report type "${it.reportTypeId}" for marketplace "${it.marketplace}".`,
      });
      continue;
    }
    const seen = (typeSeen.get(it.reportTypeId) ?? 0) + 1;
    typeSeen.set(it.reportTypeId, seen);
    const suffix = (typeCounts.get(it.reportTypeId) ?? 1) > 1 ? `_${seen}` : '';
    const filename = buildFilename(brand, it.reportTypeId, startDate, endDate, it.original, suffix);
    const name = objectName(brand, reportType, filename);
    try {
      const uploaded = await client.upload(name, it.buffer, mimeForFilename(filename));
      results.push({ filename, objectName: name, size: uploaded.size, status: 'uploaded' });
      marketplaces.add(it.marketplace);
    } catch (err) {
      results.push({
        filename,
        objectName: name,
        size: it.buffer.length,
        status: 'error',
        message: err instanceof GcsError ? err.message : 'Upload failed — please retry.',
      });
    }
  }
  return { results, marketplaces: [...marketplaces] };
}

// ── Brand creation (empty brand folder) ──────────────────────────────────────

/**
 * Marker object written at a brand's root so the (otherwise empty) brand folder
 * exists in the bucket and shows up in the brand picker before any report files
 * are uploaded. It sits at `<brand>/.keep`, NOT under a marketplace folder, so
 * the sync never lists or ingests it.
 */
export const BRAND_MARKER_OBJECT = '.keep';

/** GCS object name for a brand's marker: `<brand>/.keep`. */
export const brandMarkerObject = (brand: string): string => `${brand}/${BRAND_MARKER_OBJECT}`;

/**
 * Create a brand in the warehouse bucket by writing its marker object. Makes the
 * brand selectable in the app immediately; report files are uploaded into
 * `<brand>/<marketplace>/<folder>/` afterwards (see uploadFilesToGcs / uploadBulkToGcs).
 */
export async function createBrandInGcs(brand: string): Promise<{ brand: string; objectName: string }> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  const name = brandMarkerObject(brand);
  const body = Buffer.from(
    `Brand folder for "${brand}", created from the dashboard.\n` +
      `Upload reports into ${brand}/<marketplace>/<report folder>/.\n`,
    'utf8'
  );
  await client.upload(name, body, 'text/plain; charset=utf-8');
  return { brand, objectName: name };
}

/**
 * Delete every object under a brand's folder `<folder>/` in the warehouse
 * bucket (the marker and all report files, every marketplace). Returns the
 * count removed. Needs Storage Object Admin where the SA writes the bucket.
 */
export async function deleteBrandFiles(folder: string): Promise<number> {
  const credFile = env.gcsCredentialsFile ?? null;
  const bucket = env.GCS_BUCKET;
  const client =
    credFile !== null
      ? GcsClient.fromKeyFile(bucket, credFile, READ_WRITE_SCOPE)
      : GcsClient.fromMetadataServer(bucket);

  const objects = await client.listObjects(`${folder}/`);
  let deleted = 0;
  for (const o of objects) {
    await client.deleteObject(o.name);
    deleted++;
  }
  return deleted;
}
