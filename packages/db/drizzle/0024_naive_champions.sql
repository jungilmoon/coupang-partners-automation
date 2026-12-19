CREATE TABLE "automation_decisions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "automation_decisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"target_id" integer NOT NULL,
	"auto_verdict" text NOT NULL,
	"human_verdict" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_decisions_kind" CHECK ("automation_decisions"."kind" in ('draft', 'video')),
	CONSTRAINT "automation_decisions_verdicts" CHECK ("automation_decisions"."auto_verdict" in ('pass', 'fail') and "automation_decisions"."human_verdict" in ('pass', 'fail'))
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "sample_review_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "draft_sample_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "video_sample_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "sample_review_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_decisions_kind_target_idx" ON "automation_decisions" USING btree ("kind","target_id");--> statement-breakpoint
CREATE INDEX "automation_decisions_kind_decided_idx" ON "automation_decisions" USING btree ("kind","decided_at");