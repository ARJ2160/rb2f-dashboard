import type { Marketplace } from '@dash/shared';

/**
 * A single named upload slot shown in the stepper. `reportType` is the GCS
 * warehouse report-type id the file is assigned to (see @dash/shared/report-catalog
 * ALL_REPORT_TYPES). Several slots can share one id — e.g. Amazon SP/SB/SD
 * Campaign all map to `campaign`; the bulk upload suffixes duplicates and the
 * sync recovers the exact channel from the file's own columns.
 */
interface Slot {
  key: string;
  label: string;
  hint: string;
  reportType: string;
  /** Report has no dates of its own, so it must be dated by the page's date range. */
  needsRange?: boolean;
}
interface SlotGroup {
  group: string;
  slots: Slot[];
}

export const CATALOG: Record<Marketplace, SlotGroup[]> = {
  amazon: [
    {
      group: 'Ads',
      slots: [
        {
          key: 'sp_campaign',
          label: 'SP Campaign',
          hint: 'Sponsored Products campaign report (daily or hourly)',
          reportType: 'campaign',
        },
        {
          key: 'sb_campaign',
          label: 'SB Campaign',
          hint: 'Sponsored Brands campaign report',
          reportType: 'campaign',
        },
        {
          key: 'sd_campaign',
          label: 'SD Campaign',
          hint: 'Sponsored Display campaign report',
          reportType: 'campaign',
        },
        {
          key: 'sp_advertised',
          label: 'SP Advertised Product',
          hint: 'Per-ASIN spend & sales, Sponsored Products',
          reportType: 'advertised',
        },
        {
          key: 'sd_advertised',
          label: 'SD Advertised Product',
          hint: 'Per-ASIN spend & sales, Sponsored Display',
          reportType: 'advertised',
        },
        {
          key: 'sb_attributed',
          label: 'SB Attributed Purchases',
          hint: 'Attributed sales & units, Sponsored Brands',
          reportType: 'advertised',
        },
        {
          key: 'sp_search_term',
          label: 'SP Search Term',
          hint: 'Customer search terms, Sponsored Products',
          reportType: 'str',
        },
        {
          key: 'sb_search_term',
          label: 'SB Search Term',
          hint: 'Customer search terms, Sponsored Brands',
          reportType: 'str',
        },
        {
          key: 'sd_targeting',
          label: 'SD Targeting',
          hint: 'Targeting report, Sponsored Display',
          reportType: 'str',
        },
        {
          key: 'sp_placement',
          label: 'SP Placement',
          hint: 'Placement breakdown, Sponsored Products',
          reportType: 'placement',
        },
        {
          key: 'sb_placement',
          label: 'SB Placement',
          hint: 'Placement breakdown, Sponsored Brands',
          reportType: 'placement',
        },
      ],
    },
    {
      group: 'Sales & Pi',
      slots: [
        {
          key: 'business_report',
          label: 'Business Report',
          hint: 'Seller Central sales by ASIN (sessions, CR%)',
          reportType: 'seller_central',
          needsRange: true,
        },
        {
          key: 'vendor_central',
          label: 'VC Sales',
          hint: 'Vendor Central ordered / shipped revenue & units',
          reportType: 'vendor_central',
          needsRange: true,
        },
        {
          key: 'pi_sales',
          label: 'Amazon Pi — Sales by Geography',
          hint: 'ASIN × day × city sales + indexed glance views',
          reportType: 'pi_sales',
        },
        { key: 'sqp', label: 'SQP', hint: 'Brand Analytics Search Query Performance', reportType: 'sqp' },
        {
          key: 'gv',
          label: 'Amazon Pi — Glance Views',
          hint: 'Daily indexed glance views per ASIN',
          reportType: 'gv',
        },
        {
          key: 'search_rank',
          label: 'Amazon Pi — Search Rank',
          hint: 'Monthly organic search rank per ASIN',
          reportType: 'search_rank',
        },
        {
          key: 'keyword_sov',
          label: 'Amazon Pi — Keyword SOV',
          hint: 'Keyword share of voice / CTR / CPC / ACoS',
          reportType: 'keyword_sov',
        },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'asin_mapper',
          label: 'ASIN Mapper',
          hint: 'ASIN → Category, Brand, Selling Price, Title',
          reportType: 'asin_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign Name → Category, Type, Targeting, Branded',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  blinkit: [
    {
      group: 'Sales',
      slots: [
        {
          key: 'total_sales',
          label: 'Total Sales',
          hint: 'Order-level sales export (Sales Summary)',
          reportType: 'total_sales',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'ads',
          label: 'Ads Data',
          hint: 'Blinkit ads export — PL / PR / Banner; auto-filed into its ads_sales folder',
          reportType: 'ads',
        },
      ],
    },
    {
      group: 'Inventory & mappers',
      slots: [
        {
          key: 'inventory',
          label: 'Inventory Reports',
          hint: 'Daily stock-on-hand dump (InventoryData)',
          reportType: 'inventory',
        },
        {
          key: 'sku_mapper',
          label: 'ASIN / SKU Mapper',
          hint: 'Blinkit Item ID → SKU, Category, Price',
          reportType: 'sku_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign Name/ID → Category, SKU, City',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  swiggy_instamart: [
    {
      group: 'Sales',
      slots: [
        {
          key: 'sales',
          label: 'Total Sales',
          hint: 'Instamart sales export (date, city, store, item, GMV)',
          reportType: 'sales',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'ads',
          label: 'Ads Data',
          hint: 'Campaign spend & sales by keyword / city',
          reportType: 'ads',
        },
      ],
    },
    {
      group: 'Inventory & mappers',
      slots: [
        {
          key: 'inventory',
          label: 'Inventory Reports',
          hint: 'Daily stock-on-hand export',
          reportType: 'inventory',
        },
        {
          key: 'sku_mapper',
          label: 'ASIN / SKU Mapper',
          hint: 'Item Code → SKU / Category',
          reportType: 'sku_mapper',
        },
      ],
    },
  ],
  zepto: [
    {
      group: 'Sales',
      slots: [
        {
          key: 'sales',
          label: 'Total Sales',
          hint: 'SALES_OVERVIEW — day × city × SKU',
          reportType: 'sales',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'sp_campaign',
          label: 'SP Campaign',
          hint: 'Sponsored Product campaign report',
          reportType: 'sp_campaign',
          needsRange: true,
        },
        {
          key: 'sb_campaign',
          label: 'SB Campaign',
          hint: 'Sponsored Brand campaign report',
          reportType: 'sb_campaign',
          needsRange: true,
        },
        {
          key: 'sd_campaign',
          label: 'SD Campaign',
          hint: 'Sponsored Display campaign report',
          reportType: 'sd_campaign',
          needsRange: true,
        },
        {
          key: 'sp_keyword',
          label: 'SP Keyword Report',
          hint: 'Sponsored Product keyword report',
          reportType: 'sp_keyword',
          needsRange: true,
        },
        {
          key: 'sb_keyword',
          label: 'SB Keyword Report',
          hint: 'Sponsored Brand keyword report',
          reportType: 'sb_keyword',
          needsRange: true,
        },
        {
          key: 'sd_keyword',
          label: 'SD Keyword Report',
          hint: 'Sponsored Display keyword report',
          reportType: 'sd_keyword',
          needsRange: true,
        },
        {
          key: 'sp_city',
          label: 'SP City Ads',
          hint: 'Sponsored Product ads by city',
          reportType: 'sp_city',
          needsRange: true,
        },
        {
          key: 'sb_city',
          label: 'SB City Ads',
          hint: 'Sponsored Brand ads by city',
          reportType: 'sb_city',
          needsRange: true,
        },
        {
          key: 'sp_product',
          label: 'SP Product Report',
          hint: 'Sponsored Product SKU report',
          reportType: 'sp_product',
          needsRange: true,
        },
        {
          key: 'sb_product',
          label: 'SB Product Report',
          hint: 'Sponsored Brand SKU report',
          reportType: 'sb_product',
          needsRange: true,
        },
        {
          key: 'sd_product',
          label: 'SD Product Report',
          hint: 'Sponsored Display SKU report',
          reportType: 'sd_product',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Inventory & mappers',
      slots: [
        {
          key: 'inventory',
          label: 'Inventory Report',
          hint: 'City × SKU stock snapshot',
          reportType: 'inventory',
        },
        {
          key: 'sku_mapper',
          label: 'ASIN / SKU Mapper',
          hint: 'SKU ID (PVID) → canonical Category',
          reportType: 'sku_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign Name → Category',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  flipkart: [
    {
      group: 'Sales',
      slots: [
        {
          key: 'traffic',
          label: 'Traffic / Total Sales',
          hint: 'FSN × day: gross revenue, units, ads+organic impressions & clicks',
          reportType: 'traffic',
        },
        {
          key: 'earn_more',
          label: 'Earn More',
          hint: 'Returns, cancellations, net revenue & units',
          reportType: 'earn_more',
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'campaign',
          label: 'Campaign',
          hint: 'Campaign-level ad metrics (summary)',
          reportType: 'campaign',
          needsRange: true,
        },
        {
          key: 'consolidated_fsn',
          label: 'Consolidated FSN',
          hint: 'Advertised FSN (ASIN-level)',
          reportType: 'consolidated_fsn',
          needsRange: true,
        },
        {
          key: 'placement',
          label: 'Placement Performance',
          hint: 'Summary by placement',
          reportType: 'placement',
          needsRange: true,
        },
        {
          key: 'search_term',
          label: 'Search Term',
          hint: 'Customer search terms',
          reportType: 'search_term',
          needsRange: true,
        },
        { key: 'keyword', label: 'Keyword', hint: 'Keyword report', reportType: 'keyword', needsRange: true },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'fsn_mapper',
          label: 'FSN Mapper',
          hint: 'FSN → Category, Title, Selling Price',
          reportType: 'fsn_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign → Category',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  myntra: [
    {
      group: 'Sales',
      slots: [
        {
          key: 'total_sales',
          label: 'Total Sales',
          hint: 'Dated style sales or state totals for the selected period',
          reportType: 'total_sales',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'campaign',
          label: 'Campaign',
          hint: 'Campaign-level ad metrics',
          reportType: 'campaign',
          needsRange: true,
        },
        {
          key: 'product',
          label: 'Product',
          hint: 'Advertised Style (ASIN-level)',
          reportType: 'product',
          needsRange: true,
        },
        {
          key: 'placement',
          label: 'Placement',
          hint: 'Placement report',
          reportType: 'placement',
          needsRange: true,
        },
        {
          key: 'search_term',
          label: 'Keyword Targeting Search Term',
          hint: 'Customer search terms by campaign',
          reportType: 'search_term',
          needsRange: true,
        },
        {
          key: 'targeting',
          label: 'Product Targeting',
          hint: 'Performance by targeted product',
          reportType: 'targeting',
          needsRange: true,
        },
        {
          key: 'top_search_terms',
          label: 'Platform Top Search Terms',
          hint: 'Search volume and rank across Myntra',
          reportType: 'top_search_terms',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'style_mapper',
          label: 'Style Mapper',
          hint: 'Style → Category, Title, Price',
          reportType: 'style_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign → Category',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  nykaa: [
    {
      group: 'Sales',
      slots: [
        { key: 'mis', label: 'MIS (Fashion)', hint: 'Sales from Nykaa Fashion MIS', reportType: 'mis' },
        {
          key: 'sales_report',
          label: 'Sales Report (Seller)',
          hint: 'Sales from the Seller Portal',
          reportType: 'sales_report',
        },
      ],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'ad_report',
          label: 'Ad Report',
          hint: 'Campaign-level ad metrics',
          reportType: 'ad_report',
          needsRange: true,
        },
        {
          key: 'sku_report',
          label: 'SKU Report',
          hint: 'Advertised SKU (ASIN-level)',
          reportType: 'sku_report',
          needsRange: true,
        },
        {
          key: 'placement',
          label: 'Placement',
          hint: 'Placement report',
          reportType: 'placement',
          needsRange: true,
        },
        {
          key: 'sku_sov',
          label: 'SKU SOV',
          hint: 'Share of voice per SKU',
          reportType: 'sku_sov',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'sku_mapper',
          label: 'SKU Mapper',
          hint: 'SKU → Category, Title, Price',
          reportType: 'sku_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign → Category',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  firstcry: [
    {
      group: 'Sales',
      slots: [{ key: 'sales', label: 'Sales Report', hint: 'SKU × day sales', reportType: 'sales' }],
    },
    {
      group: 'Ads',
      slots: [
        {
          key: 'perf_product',
          label: 'Performance Product',
          hint: 'Advertised SKU (ASIN-level)',
          reportType: 'perf_product',
          needsRange: true,
        },
        {
          key: 'perf_category',
          label: 'Performance Category',
          hint: 'Category-level ad metrics (pre-rolled)',
          reportType: 'perf_category',
          needsRange: true,
        },
        {
          key: 'perf_keyword',
          label: 'Performance Keyword',
          hint: 'Powers the Search Terms view',
          reportType: 'perf_keyword',
          needsRange: true,
        },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'sku_mapper',
          label: 'SKU Mapper',
          hint: 'SKU → Category, Title, Price',
          reportType: 'sku_mapper',
        },
        {
          key: 'campaign_mapper',
          label: 'Campaign Mapper',
          hint: 'Campaign → Category',
          reportType: 'campaign_mapper',
        },
      ],
    },
  ],
  meesho: [
    {
      group: 'Sales',
      slots: [
        { key: 'br', label: 'Business Report', hint: 'SKU × day gross sales (+ state)', reportType: 'br' },
        {
          key: 'orders',
          label: 'Orders Report',
          hint: 'Order status → net (delivered / returned / RTO / cancelled)',
          reportType: 'orders',
        },
      ],
    },
    {
      group: 'Mappers',
      slots: [
        {
          key: 'sku_mapper',
          label: 'SKU Mapper',
          hint: 'SKU → Category, Title, Price',
          reportType: 'sku_mapper',
        },
      ],
    },
  ],
};
