CREATE TABLE "zp_ad_city" (
	"profile_id" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"channel" text NOT NULL,
	"city" text NOT NULL,
	"spend" double precision DEFAULT 0 NOT NULL,
	"asales" double precision DEFAULT 0 NOT NULL,
	"aunits" double precision DEFAULT 0 NOT NULL,
	"atc" double precision DEFAULT 0 NOT NULL,
	"clicks" double precision DEFAULT 0 NOT NULL,
	"impressions" double precision DEFAULT 0 NOT NULL,
	"same_skus" double precision DEFAULT 0 NOT NULL,
	"other_skus" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "zp_ad_city_pk" PRIMARY KEY("profile_id","period_from","period_to","channel","city")
);
