ALTER TABLE "settings" ADD COLUMN "video_style" text DEFAULT 'ad_a' NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "style" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "ad_assets" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_video_style_known" CHECK ("settings"."video_style" in ('ad_a', 'ad_b', 'classic'));--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_style_known" CHECK ("videos"."style" in ('ad_a', 'ad_b', 'classic'));