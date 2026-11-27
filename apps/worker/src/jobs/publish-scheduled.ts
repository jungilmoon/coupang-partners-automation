// Every 30 min — publish approved posts whose time has come. Re-runs every check right before
// publishing and re-checks the daily publish limit (no bulk publishing).
import { allChecksPassed, loadDraftForReview } from "@repo/content";
import { getSettings, schema } from "@repo/db";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

export async function runPublishScheduled(deps: JobDeps): Promise<JobDetail> {
  const { db } = deps;
  const now = deps.now();
  const today = kstDate(now);

  const due = await db
    .select({ id: schema.posts.id })
    .from(schema.posts)
    .where(and(eq(schema.posts.status, "scheduled"), lte(schema.posts.scheduledAt, now)))
    .orderBy(asc(schema.posts.scheduledAt), asc(schema.posts.id));

  const { dailyPublishLimit } = await getSettings(db);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.posts)
    // Every post published today counts, even if it was unpublished afterwards: taking a post
    // down must not free a slot for another publication the same day.
    .where(sql`to_char((${schema.posts.publishedAt} at time zone 'Asia/Seoul'), 'YYYY-MM-DD') = ${today}`);
  let publishedToday = Number(row?.n ?? 0);

  let published = 0;
  let flagged = 0;
  let skipped = 0;
  for (const { id } of due) {
    if (publishedToday >= dailyPublishLimit) {
      skipped++; // stays scheduled; the next day's runs pick it up
      continue;
    }
    const view = await loadDraftForReview(db, id, { now });
    if (!view?.draft || !allChecksPassed(view.checks)) {
      await db
        .update(schema.posts)
        .set({ status: "needs_update", scheduledAt: null })
        .where(and(eq(schema.posts.id, id), eq(schema.posts.status, "scheduled")));
      flagged++;
      continue;
    }
    const updated = await db
      .update(schema.posts)
      .set({ status: "published", publishedAt: now })
      .where(and(eq(schema.posts.id, id), eq(schema.posts.status, "scheduled")))
      .returning({ id: schema.posts.id });
    if (updated.length > 0) {
      published++;
      publishedToday++;
    }
  }

  if (published > 0 || flagged > 0) await deps.revalidate();
  return { published, flagged, skipped };
}
