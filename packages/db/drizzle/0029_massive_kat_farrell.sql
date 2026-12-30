CREATE TABLE "stock_clips" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stock_clips_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"page" text NOT NULL,
	"title" text NOT NULL,
	"shows" text NOT NULL,
	"duration_sec" double precision NOT NULL,
	"start_sec" double precision DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"uploaded" boolean DEFAULT false NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_clips_times" CHECK ("stock_clips"."duration_sec" > 0 and "stock_clips"."start_sec" >= 0 and "stock_clips"."start_sec" < "stock_clips"."duration_sec")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_clips_page_key" ON "stock_clips" USING btree ("page");