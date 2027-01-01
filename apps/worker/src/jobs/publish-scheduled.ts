// Every 30 min — publish approved posts whose time has come. Re-runs every check right before
// publishing and re-checks the daily publish limit (no bulk publishing).
import { addVideoTasks, allChecksPassed, loadDraftForReview } from "@repo/content";
import { getAutomation, getSettings, schema } from "@repo/db";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { runAutoApprove } from "./auto-approve";
import { runDailyVideos } from "./daily-videos";
import { kstDate } from "./shared";
import { sanitizeError } from "../sanitize";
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
    .select({ id: schema.posts.id, firstPublishedAt: schema.posts.publishedAt })
    .from(schema.posts)
    .where(and(eq(schema.posts.status, "scheduled"), lte(schema.posts.scheduledAt, now)))
    .orderBy(asc(schema.posts.scheduledAt), asc(schema.posts.id));

  const { dailyPublishLimit } = await getSettings(db);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.posts)
    // Every post first published today counts, even if it was unpublished afterwards: taking a post
    // down must not free a slot for another publication the same day.
    .where(sql`to_char((${schema.posts.publishedAt} at time zone 'Asia/Seoul'), 'YYYY-MM-DD') = ${today}`);
  let publishedToday = Number(row?.n ?? 0);

  let published = 0;
  // Step 12d: with the video switch on, each new publication gets its video today. It is written down in the
  // same transaction as the publication, so no video is forgotten when a later post fails.
  const withVideos = Boolean(deps.enqueueVideo) && due.length > 0 && (await getAutomation(db)).videoAutoCreate;
  let flagged = 0;
  let skipped = 0;
  for (const { id, firstPublishedAt } of due) {
    // A post that was published before (back from a price update) is not a new publication: it keeps
    // its first date and does not use the daily limit.
    if (!firstPublishedAt && publishedToday >= dailyPublishLimit) {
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
    const done = await db.transaction(async (tx) => {
      const updated = await tx
        .update(schema.posts)
        .set({ status: "published", publishedAt: firstPublishedAt ?? now })
        .where(and(eq(schema.posts.id, id), eq(schema.posts.status, "scheduled")))
        .returning({ id: schema.posts.id });
      if (updated.length === 0) return false;
      // A republished post keeps the finished video it has: it may already be on YouTube, Threads and Instagram.
      const [video] = withVideos ? await tx.select({ status: schema.videos.status, url: schema.videos.videoUrl }).from(schema.videos).where(eq(schema.videos.postId, id)) : [];
      if (withVideos && !video?.url && video?.status !== "distributed") await addVideoTasks(tx, { posts: [{ postId: id, fresh: !firstPublishedAt }], now });
      return true;
    });
    if (done) {
      published++;
      if (!firstPublishedAt) publishedToday++;
    }
  }

  if (published > 0 || flagged > 0) await deps.revalidate();
  // The day's videos are worked through at every run, so a step that failed is taken up again. A problem
  // there must not fail the publications.
  let videosQueued: number | null = null;
  try {
    videosQueued = await runDailyVideos(deps);
  } catch (e) {
    console.warn(`[publish-scheduled] daily videos: ${sanitizeError(e)}`);
    await deps.notify?.("오늘의 영상 점검 오류", `${sanitizeError(e)}\n30분 뒤 다시 합니다.`).catch(() => undefined);
  }
  return {
    published,
    flagged,
    skipped,
    ...(autoApproved !== null ? { autoApproved } : {}),
    ...(videosQueued !== null ? { videosQueued } : {}),
  };
}
