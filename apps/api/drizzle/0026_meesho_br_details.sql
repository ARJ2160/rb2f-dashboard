ALTER TABLE "me_daily_sku_sales" ADD COLUMN "category" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "me_daily_sku_sales" ADD COLUMN "net_revenue" double precision;--> statement-breakpoint
ALTER TABLE "me_daily_sku_sales" ADD COLUMN "net_units" double precision;--> statement-breakpoint
ALTER TABLE "me_daily_sku_sales" ADD COLUMN "returned_units" double precision;--> statement-breakpoint
ALTER TABLE "me_daily_sku_sales" ADD COLUMN "rto_units" double precision;--> statement-breakpoint
ALTER TABLE "me_daily_sku_sales" ADD COLUMN "cancelled_units" double precision;