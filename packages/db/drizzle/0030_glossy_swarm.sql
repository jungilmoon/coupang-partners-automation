CREATE TABLE "video_tasks" (
	"post_id" integer PRIMARY KEY NOT NULL,
	"day" date NOT NULL,
	"fresh" boolean DEFAULT true NOT NULL,
	"step" text,
	"tries" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone,
	"rejects" integer DEFAULT 0 NOT NULL,
	"note" text,
	"done_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_tasks" ADD CONSTRAINT "video_tasks_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;