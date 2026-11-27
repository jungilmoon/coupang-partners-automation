CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"daily_publish_limit" integer DEFAULT 3 NOT NULL,
	"coupang_hourly_limit" integer DEFAULT 20 NOT NULL,
	"llm_monthly_budget_krw" integer DEFAULT 30000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_single_row" CHECK ("settings"."id" = 1),
	CONSTRAINT "settings_daily_publish_limit_range" CHECK ("settings"."daily_publish_limit" between 1 and 10),
	CONSTRAINT "settings_coupang_hourly_limit_range" CHECK ("settings"."coupang_hourly_limit" between 1 and 30),
	CONSTRAINT "settings_llm_budget_nonnegative" CHECK ("settings"."llm_monthly_budget_krw" >= 0)
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "editor_notes" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "reviewed_at" timestamp with time zone;