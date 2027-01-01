// The videos the automation still has to make (2027-01-01 operator decision: a post's video is made the
// day it is published, and older posts never hold up today's). One row per post published while the switch
// is on; the worker takes the next step of each every 30 minutes until the video is made and uploaded.
import { schema } from "@repo/db";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { ContentDb } from "./db";
import { kstDayStart } from "./references";

const t = schema.videoTasks;
export type VideoTask = typeof t.$inferSelect;

const KST_OFFSET_MS = 9 * 3_600_000;
const kstDay = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

/** Remembers the posts just published. A post published again starts over. */
export async function addVideoTasks(db: ContentDb, { posts, now }: { posts: { postId: number; fresh: boolean }[]; now: Date }): Promise<void> {
  for (const { postId, fresh } of posts) {
    const row = { day: kstDay(now), fresh, step: null, tries: 0, nextTryAt: null, rejects: 0, note: null, held: false, doneAt: null, error: null, createdAt: now };
    await db.insert(t).values({ postId, ...row }).onConflictDoUpdate({ target: t.postId, set: row });
  }
}

/** Fresh posts first, the oldest day first. */
export const listOpenVideoTasks = (db: ContentDb): Promise<VideoTask[]> =>
  db.select().from(t).where(and(isNull(t.doneAt), eq(t.held, false))).orderBy(desc(t.fresh), asc(t.day), asc(t.postId));

export async function hasOpenVideoTask(db: ContentDb, by: { postId?: number; videoId?: number }): Promise<VideoTask | null> {
  const post = by.postId !== undefined ? eq(t.postId, by.postId) : by.videoId !== undefined ? eq(t.postId, sql`(select post_id from videos where id = ${by.videoId})`) : null;
  if (!post) return null;
  const [row] = await db.select().from(t).where(and(post, isNull(t.doneAt), eq(t.held, false)));
  return row ?? null;
}

// --- Finished videos that go up later, one a day after the day's own (2027-01-01) ---

/** Puts finished videos in the waiting line. The line follows the video numbers. */
export async function holdVideos(db: ContentDb, { videoIds, now }: { videoIds: number[]; now: Date }): Promise<void> {
  const rows = await db.select({ postId: schema.videos.postId }).from(schema.videos).where(inArray(schema.videos.id, videoIds));
  for (const { postId } of rows) {
    const row = { day: kstDay(now), fresh: false, step: null, tries: 0, nextTryAt: null, rejects: 0, note: null, held: true, doneAt: null, error: null, createdAt: now };
    await db.insert(t).values({ postId, ...row }).onConflictDoUpdate({ target: t.postId, set: row });
  }
}

/** The waiting line, next one first. */
export const listHeldVideos = (db: ContentDb) =>
  db
    .select({ video: schema.videos, postStatus: schema.posts.status })
    .from(t)
    .innerJoin(schema.videos, eq(schema.videos.postId, t.postId))
    .innerJoin(schema.posts, eq(schema.posts.id, t.postId))
    .where(and(eq(t.held, true), isNull(t.doneAt)))
    .orderBy(asc(schema.videos.id));

/** True while the video waits its turn: passing QA again must not upload it. */
export async function isVideoHeld(db: ContentDb, videoId: number): Promise<boolean> {
  return (await listHeldVideos(db)).some((h) => h.video.id === videoId);
}

/** Its turn has come: from now on it is one of today's videos. */
export async function releaseHeldVideo(db: ContentDb, { postId, now }: { postId: number; now: Date }): Promise<void> {
  await db.update(t).set({ held: false, day: kstDay(now), note: "차례를 기다리던 영상" }).where(and(eq(t.postId, postId), eq(t.held, true)));
}

/** Videos that went public on YouTube, Threads or Instagram on this KST day. */
export async function countVideosUploadedOfDay(db: ContentDb, now: Date): Promise<number> {
  const p = schema.socialPosts;
  const rows = await db
    .selectDistinct({ id: p.videoId })
    .from(p)
    .where(and(inArray(p.platform, ["youtube", "threads", "instagram"]), eq(p.status, "published"), eq(p.visibility, "public"), gte(p.publishedAt, kstDayStart(now))));
  return rows.length;
}

export async function updateVideoTask(db: ContentDb, postId: number, values: Partial<Omit<VideoTask, "postId" | "createdAt">>): Promise<void> {
  await db.update(t).set(values).where(eq(t.postId, postId));
}

/** The script was refused, or no photo could be read: after a few of these a fallback is used. */
export async function rejectVideoTask(db: ContentDb, postId: number): Promise<void> {
  await db.update(t).set({ rejects: sql`${t.rejects} + 1` }).where(and(eq(t.postId, postId), isNull(t.doneAt)));
}

/** Tonight's report: today's posts, what was finished today and what is still open. */
export const listVideoTasksForReport = (db: ContentDb, now: Date) =>
  db
    .select({ task: t, title: schema.posts.title })
    .from(t)
    .innerJoin(schema.posts, eq(schema.posts.id, t.postId))
    .where(and(eq(t.held, false), or(eq(t.day, kstDay(now)), isNull(t.doneAt), gte(t.doneAt, kstDayStart(now)))))
    .orderBy(desc(t.fresh), asc(t.day), asc(t.postId));
