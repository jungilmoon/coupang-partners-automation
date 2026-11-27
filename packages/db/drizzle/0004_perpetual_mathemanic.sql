CREATE TABLE "report_orders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "report_orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"date" date NOT NULL,
	"sub_id" text NOT NULL,
	"coupang_product_id" text NOT NULL,
	"product_name" text,
	"quantity" integer DEFAULT 0 NOT NULL,
	"gmv" integer DEFAULT 0 NOT NULL,
	"commission" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "base_score" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "score_reason" text;--> statement-breakpoint
CREATE INDEX "report_orders_date_product_idx" ON "report_orders" USING btree ("date","coupang_product_id");--> statement-breakpoint
UPDATE "topics" SET "base_score" = "score";