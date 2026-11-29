-- Instamart (im_*) + Zepto (zp_*) tables for roasty-dashboard
-- ---------------------------------------------------------------------------
-- Two ways to apply this:
--   1. CANONICAL (keeps drizzle's migration snapshot in sync):
--        cd apps/api && bun run db:generate && bun run db:migrate
--      (run on a machine whose node_modules match its OS — drizzle-kit needs
--       a native esbuild binary, which is why it could not be generated for you.)
--   2. DIRECT: paste this file into the Supabase SQL editor (or psql). Safe to
--      re-run — every statement uses IF NOT EXISTS.
-- ===========================================================================

-- ── Swiggy Instamart ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "im_sales" (
  "profile_id" text NOT NULL,
  "date" date NOT NULL,
  "city" text NOT NULL,
  "area" text DEFAULT '' NOT NULL,
  "store_id" text DEFAULT '' NOT NULL,
  "item_code" text NOT NULL,
  "combo_item_code" text DEFAULT '' NOT NULL,
  "product_name" text DEFAULT '' NOT NULL,
  "variant" text DEFAULT '' NOT NULL,
  "l1_category" text DEFAULT '' NOT NULL,
  "l3_category" text DEFAULT '' NOT NULL,
  "mrp" double precision DEFAULT 0 NOT NULL,
  "units" double precision DEFAULT 0 NOT NULL,
  "gmv" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "im_sales_pk" PRIMARY KEY ("profile_id","date","city","area","store_id","item_code","combo_item_code")
);
CREATE INDEX IF NOT EXISTS "im_sales_date_idx" ON "im_sales" ("profile_id","date");

CREATE TABLE IF NOT EXISTS "im_ads" (
  "profile_id" text NOT NULL,
  "date" date NOT NULL,
  "campaign_id" text NOT NULL,
  "campaign_name" text DEFAULT '' NOT NULL,
  "ad_type" text NOT NULL,
  "keyword" text DEFAULT '' NOT NULL,
  "match_type" text DEFAULT '' NOT NULL,
  "product_name" text DEFAULT '' NOT NULL,
  "city" text DEFAULT '' NOT NULL,
  "impressions" double precision DEFAULT 0 NOT NULL,
  "clicks" double precision DEFAULT 0 NOT NULL,
  "a2c" double precision DEFAULT 0 NOT NULL,
  "conversions" double precision DEFAULT 0 NOT NULL,
  "gmv" double precision DEFAULT 0 NOT NULL,
  "direct_gmv_7" double precision DEFAULT 0 NOT NULL,
  "direct_gmv_14" double precision DEFAULT 0 NOT NULL,
  "spend" double precision DEFAULT 0 NOT NULL,
  "branded_clicks" double precision DEFAULT 0 NOT NULL,
  "rank_weighted" double precision DEFAULT 0 NOT NULL,
  "rank_impr" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "im_ads_pk" PRIMARY KEY ("profile_id","date","campaign_id","ad_type","keyword","match_type","product_name","city")
);
CREATE INDEX IF NOT EXISTS "im_ads_date_idx" ON "im_ads" ("profile_id","date");

CREATE TABLE IF NOT EXISTS "im_sku_map" (
  "profile_id" text NOT NULL,
  "key" text NOT NULL,
  "product_name" text DEFAULT '' NOT NULL,
  "sku" text DEFAULT '' NOT NULL,
  "category" text DEFAULT '' NOT NULL,
  "price" double precision,
  CONSTRAINT "im_sku_map_pk" PRIMARY KEY ("profile_id","key")
);

-- ── Zepto ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "zp_sales" (
  "profile_id" text NOT NULL,
  "date" date NOT NULL,
  "city" text NOT NULL,
  "sku_id" text NOT NULL,
  "sku_name" text DEFAULT '' NOT NULL,
  "brand" text DEFAULT '' NOT NULL,
  "manufacturer_id" text DEFAULT '' NOT NULL,
  "manufacturer_name" text DEFAULT '' NOT NULL,
  "report_category" text DEFAULT '' NOT NULL,
  "units" double precision DEFAULT 0 NOT NULL,
  "gmv" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "zp_sales_pk" PRIMARY KEY ("profile_id","date","city","sku_id")
);
CREATE INDEX IF NOT EXISTS "zp_sales_date_idx" ON "zp_sales" ("profile_id","date");

CREATE TABLE IF NOT EXISTS "zp_inventory" (
  "profile_id" text NOT NULL,
  "snapshot_date" date NOT NULL,
  "city" text NOT NULL,
  "sku_code" text NOT NULL,
  "ean" text DEFAULT '' NOT NULL,
  "sku_name" text DEFAULT '' NOT NULL,
  "report_category" text DEFAULT '' NOT NULL,
  "sub_category" text DEFAULT '' NOT NULL,
  "brand" text DEFAULT '' NOT NULL,
  "manufacturer_name" text DEFAULT '' NOT NULL,
  "manufacturer_id" text DEFAULT '' NOT NULL,
  "units" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "zp_inventory_pk" PRIMARY KEY ("profile_id","snapshot_date","city","sku_code")
);
CREATE INDEX IF NOT EXISTS "zp_inventory_snap_idx" ON "zp_inventory" ("profile_id","snapshot_date");

CREATE TABLE IF NOT EXISTS "zp_ad_campaign" (
  "profile_id" text NOT NULL,
  "period_from" date NOT NULL,
  "period_to" date NOT NULL,
  "channel" text NOT NULL,
  "campaign_name" text NOT NULL,
  "campaign_type" text DEFAULT '' NOT NULL,
  "status" text DEFAULT '' NOT NULL,
  "brand_id" text DEFAULT '' NOT NULL,
  "brand_name" text DEFAULT '' NOT NULL,
  "daily_budget" double precision DEFAULT 0 NOT NULL,
  "unique_reach" double precision DEFAULT 0 NOT NULL,
  "unique_considerations" double precision DEFAULT 0 NOT NULL,
  "spend" double precision DEFAULT 0 NOT NULL,
  "asales" double precision DEFAULT 0 NOT NULL,
  "aunits" double precision DEFAULT 0 NOT NULL,
  "atc" double precision DEFAULT 0 NOT NULL,
  "clicks" double precision DEFAULT 0 NOT NULL,
  "impressions" double precision DEFAULT 0 NOT NULL,
  "same_skus" double precision DEFAULT 0 NOT NULL,
  "other_skus" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "zp_ad_campaign_pk" PRIMARY KEY ("profile_id","period_from","period_to","channel","campaign_name")
);
CREATE INDEX IF NOT EXISTS "zp_ad_campaign_period_idx" ON "zp_ad_campaign" ("profile_id","period_from","period_to");

CREATE TABLE IF NOT EXISTS "zp_ad_keyword" (
  "profile_id" text NOT NULL,
  "period_from" date NOT NULL,
  "period_to" date NOT NULL,
  "channel" text NOT NULL,
  "keyword" text NOT NULL,
  "match_type" text DEFAULT '' NOT NULL,
  "campaign_id" text DEFAULT '' NOT NULL,
  "campaign_name" text DEFAULT '' NOT NULL,
  "spend" double precision DEFAULT 0 NOT NULL,
  "asales" double precision DEFAULT 0 NOT NULL,
  "aunits" double precision DEFAULT 0 NOT NULL,
  "atc" double precision DEFAULT 0 NOT NULL,
  "clicks" double precision DEFAULT 0 NOT NULL,
  "impressions" double precision DEFAULT 0 NOT NULL,
  "same_skus" double precision DEFAULT 0 NOT NULL,
  "other_skus" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "zp_ad_keyword_pk" PRIMARY KEY ("profile_id","period_from","period_to","channel","campaign_id","keyword","match_type")
);
CREATE INDEX IF NOT EXISTS "zp_ad_keyword_period_idx" ON "zp_ad_keyword" ("profile_id","period_from","period_to");

CREATE TABLE IF NOT EXISTS "zp_ad_product" (
  "profile_id" text NOT NULL,
  "period_from" date NOT NULL,
  "period_to" date NOT NULL,
  "channel" text NOT NULL,
  "product_id" text NOT NULL,
  "product_name" text DEFAULT '' NOT NULL,
  "report_category" text DEFAULT '' NOT NULL,
  "campaign_id" text DEFAULT '' NOT NULL,
  "campaign_name" text DEFAULT '' NOT NULL,
  "spend" double precision DEFAULT 0 NOT NULL,
  "asales" double precision DEFAULT 0 NOT NULL,
  "aunits" double precision DEFAULT 0 NOT NULL,
  "atc" double precision DEFAULT 0 NOT NULL,
  "clicks" double precision DEFAULT 0 NOT NULL,
  "impressions" double precision DEFAULT 0 NOT NULL,
  "same_skus" double precision DEFAULT 0 NOT NULL,
  "other_skus" double precision DEFAULT 0 NOT NULL,
  CONSTRAINT "zp_ad_product_pk" PRIMARY KEY ("profile_id","period_from","period_to","channel","campaign_id","product_id")
);
CREATE INDEX IF NOT EXISTS "zp_ad_product_period_idx" ON "zp_ad_product" ("profile_id","period_from","period_to");

CREATE TABLE IF NOT EXISTS "zp_sku_map" (
  "profile_id" text NOT NULL,
  "sku_id" text NOT NULL,
  "sku_name" text DEFAULT '' NOT NULL,
  "category" text DEFAULT '' NOT NULL,
  CONSTRAINT "zp_sku_map_pk" PRIMARY KEY ("profile_id","sku_id")
);

CREATE TABLE IF NOT EXISTS "zp_campaign_map" (
  "profile_id" text NOT NULL,
  "campaign_name" text NOT NULL,
  "category" text DEFAULT '' NOT NULL,
  CONSTRAINT "zp_campaign_map_pk" PRIMARY KEY ("profile_id","campaign_name")
);
