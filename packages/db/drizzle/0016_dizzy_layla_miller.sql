CREATE TYPE "public"."social_platform" AS ENUM('youtube', 'instagram', 'threads');--> statement-breakpoint
CREATE TYPE "public"."social_post_status" AS ENUM('queued', 'uploading', 'published', 'failed');--> statement-breakpoint
CREATE TABLE "social_accounts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "social_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"platform" "social_platform" NOT NULL,
	"external_id" text NOT NULL,
	"account_name" text NOT NULL,
	"token_enc" text NOT NULL,
	"expires_at" timestamp with time zone,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_accounts_platform_unique" UNIQUE("platform")
);
--> statement-breakpoint
CREATE TABLE "social_posts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "social_posts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"video_id" integer NOT NULL,
	"platform" "social_platform" NOT NULL,
	"visibility" text NOT NULL,
	"title" text,
	"caption" text NOT NULL,
	"status" "social_post_status" DEFAULT 'queued' NOT NULL,
	"external_id" text,
	"url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_posts_video_idx" ON "social_posts" USING btree ("video_id","platform");