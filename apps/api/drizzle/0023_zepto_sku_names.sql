CREATE TABLE "zp_sku_name_map" (
	"profile_id" text NOT NULL,
	"name_key" text NOT NULL,
	"category" text NOT NULL,
	CONSTRAINT "zp_sku_name_map_pk" PRIMARY KEY("profile_id","name_key")
);
--> statement-breakpoint
ALTER TABLE "zp_sku_map" ADD COLUMN "by_name" boolean DEFAULT false NOT NULL;