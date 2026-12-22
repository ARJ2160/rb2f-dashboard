CREATE TABLE "my_sales_summary" (
	"profile_id" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"style_id" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"revenue" double precision NOT NULL,
	"units" double precision NOT NULL,
	CONSTRAINT "my_sales_summary_pk" PRIMARY KEY("profile_id","period_from","period_to","state","style_id","category")
);
