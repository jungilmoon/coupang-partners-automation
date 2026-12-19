// Every 30 min — publish approved posts whose time has come. Re-runs every check right before
// publishing and re-checks the daily publish limit (no bulk publishing).
import { allChecksPassed, loadDraftForReview } from "@repo/content";
import { getAutomation, getSettings, schema } from "@repo/db";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { runAutoApprove } from "./auto-approve";
import { automationBudgetPaused } from "./budget-guard";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

export async function runPublishScheduled(deps: JobDeps): Promise<JobDetail> {
  const { db } = deps;
  const now = deps.now();
  const today = kstDate(now);
  // Step 12d: with the switch on, the review queue is approved first (at most 30 minutes after
  // turning it on, every waiting draft is scheduled).
  // A problem there must not stop the publications that are due.
  const autoApproved = await runAutoApprove(deps).catch((e: unknown) => {
    console.warn(`[publish-scheduled] auto-approval skipped: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  });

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
  const publishedIds: number[] = [];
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
      publishedIds.push(id);
      publishedToday++;
    }
  }

  if (published > 0 || flagged > 0) await deps.revalidate();
  // Step 12d: the video switch starts script → voice → render → QA for each new publication.
  let videosQueued: number | null = null;
  if ((await getAutomation(db)).videoAutoCreate && deps.enqueueVideo) {
    videosQueued = 0;
    // Step 15: nothing automatic starts while a daily cap is near its limit.
    const paused = publishedIds.length > 0 && (await automationBudgetPaused(deps));
    for (const postId of paused ? [] : publishedIds) {
      try {
        await deps.enqueueVideo("generate-video-script", { postId });
        videosQueued++;
      } catch (e) {
        console.warn(`[publish-scheduled] could not queue the video of post ${postId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return {
    published,
    flagged,
    skipped,
    ...(autoApproved !== null ? { autoApproved } : {}),
    ...(videosQueued !== null ? { videosQueued } : {}),
  };
}
