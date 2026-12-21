CREATE TYPE "public"."topic_keyword_kind" AS ENUM('season', 'evergreen');--> statement-breakpoint
CREATE TABLE "topic_keywords" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "topic_keywords_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "topic_keyword_kind" NOT NULL,
	"month" integer,
	"keyword" text NOT NULL,
	"category_id" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_keywords_kind_month_keyword_key" UNIQUE NULLS NOT DISTINCT("kind","month","keyword"),
	CONSTRAINT "topic_keywords_month_matches_kind" CHECK (("topic_keywords"."kind" = 'season' and "topic_keywords"."month" between 1 and 12) or ("topic_keywords"."kind" = 'evergreen' and "topic_keywords"."month" is null)),
	CONSTRAINT "topic_keywords_keyword_length" CHECK (char_length("topic_keywords"."keyword") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "topic_keywords_installed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topic_keywords" ADD CONSTRAINT "topic_keywords_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;