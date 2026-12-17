CREATE TYPE "public"."video_status" AS ENUM('script', 'rendering', 'in_review', 'distributed', 'failed');--> statement-breakpoint
CREATE TABLE "videos" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "videos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"post_id" integer NOT NULL,
	"code" text NOT NULL,
	"script_json" jsonb,
	"voice_url" text,
	"video_url" text,
	"duration_sec" integer,
	"status" "video_status" DEFAULT 'script' NOT NULL,
	"llm_model" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "videos_post_id_unique" UNIQUE("post_id"),
	CONSTRAINT "videos_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "videos_created_idx" ON "videos" USING btree ("created_at");