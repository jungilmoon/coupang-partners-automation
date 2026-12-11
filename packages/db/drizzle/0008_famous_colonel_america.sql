CREATE TYPE "public"."reference_source" AS ENUM('search', 'manual');--> statement-breakpoint
CREATE TYPE "public"."reference_status" AS ENUM('pending', 'analyzed', 'failed');--> statement-breakpoint
CREATE TABLE "video_references" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "video_references_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"youtube_video_id" text NOT NULL,
	"source" "reference_source" NOT NULL,
	"keyword" text,
	"title" text,
	"channel_title" text,
	"duration_sec" integer,
	"view_count" bigint,
	"published_at" timestamp with time zone,
	"metadata_fetched_at" timestamp with time zone,
	"status" "reference_status" DEFAULT 'pending' NOT NULL,
	"analysis" jsonb,
	"model" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"analyzed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "video_references_video_uq" ON "video_references" USING btree ("youtube_video_id");--> statement-breakpoint
CREATE INDEX "video_references_created_idx" ON "video_references" USING btree ("created_at");