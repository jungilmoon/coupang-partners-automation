ALTER TABLE "settings" ADD COLUMN "topic_auto_approve_daily" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "topic_auto_approve_min_score_pct" integer DEFAULT 70 NOT NULL;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "auto_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_topic_auto_approve_daily_range" CHECK ("settings"."topic_auto_approve_daily" between 0 and 3);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_topic_auto_approve_min_score_range" CHECK ("settings"."topic_auto_approve_min_score_pct" between 50 and 100);