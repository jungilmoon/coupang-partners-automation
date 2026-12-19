ALTER TYPE "public"."social_post_status" ADD VALUE 'deleted';--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "threads_auto_upload" boolean DEFAULT false NOT NULL;