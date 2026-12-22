CREATE TABLE "my_style_sku_map" (
	"profile_id" text NOT NULL,
	"seller_sku" text NOT NULL,
	"style_id" text NOT NULL,
	CONSTRAINT "my_style_sku_map_pk" PRIMARY KEY("profile_id","seller_sku")
);
--> statement-breakpoint
ALTER TABLE "my_daily_style_sales" ADD COLUMN "seller_sku" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "my_daily_style_sales" ADD COLUMN "article_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "my_daily_style_sales" DROP CONSTRAINT "my_daily_style_sales_pk";
--> statement-breakpoint
ALTER TABLE "my_daily_style_sales" ADD CONSTRAINT "my_daily_style_sales_pk" PRIMARY KEY("profile_id","date","style_id","state","seller_sku");