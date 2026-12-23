import { MARKETPLACES, type Marketplace } from './marketplaces';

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
    id: 'sd_keyword',
    label: 'SD Keyword',
    folder: 'sd_keyword',
    marketplace: 'zepto',
    hint: 'Sponsored Display keyword report',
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

const byMarket = {
  amazon: AMAZON_REPORT_TYPES,
  blinkit: BLINKIT_REPORT_TYPES,
  swiggy_instamart: SWIGGY_INSTAMART_REPORT_TYPES,
  zepto: ZEPTO_REPORT_TYPES,
  flipkart: FLIPKART_REPORT_TYPES,
  myntra: MYNTRA_REPORT_TYPES,
  nykaa: NYKAA_REPORT_TYPES,
  firstcry: FIRSTCRY_REPORT_TYPES,
  meesho: MEESHO_REPORT_TYPES,
} satisfies Record<Marketplace, readonly ReportType[]>;

export const ALL_REPORT_TYPES = MARKETPLACES.flatMap((id) => byMarket[id]);

export function reportTypesForMarketplace(marketplace: Marketplace): readonly ReportType[] {
  return byMarket[marketplace];
}

export function findReportType(marketplace: Marketplace, id: string): ReportType | undefined {
  return byMarket[marketplace].find((r) => r.id === id);
}
