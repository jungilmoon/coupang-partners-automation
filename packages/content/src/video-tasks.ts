// The videos the automation still has to make (2027-01-01 operator decision: a post's video is made the
// day it is published, and older posts never hold up today's). One row per post published while the switch
// is on; the worker takes the next step of each every 30 minutes until the video is made and uploaded.
import { schema } from "@repo/db";
import { and, asc, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import type { ContentDb } from "./db";
import { kstDayStart } from "./references";

const t = schema.videoTasks;
export type VideoTask = typeof t.$inferSelect;

const KST_OFFSET_MS = 9 * 3_600_000;
const kstDay = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

/** Remembers the posts just published. A post published again starts over. */
export async function addVideoTasks(db: ContentDb, { posts, now }: { posts: { postId: number; fresh: boolean }[]; now: Date }): Promise<void> {
  for (const { postId, fresh } of posts) {
    const row = { day: kstDay(now), fresh, step: null, tries: 0, nextTryAt: null, rejects: 0, note: null, doneAt: null, error: null, createdAt: now };
    await db.insert(t).values({ postId, ...row }).onConflictDoUpdate({ target: t.postId, set: row });
  }
}

/** Fresh posts first, the oldest day first. */
export const listOpenVideoTasks = (db: ContentDb): Promise<VideoTask[]> =>
  db.select().from(t).where(isNull(t.doneAt)).orderBy(desc(t.fresh), asc(t.day), asc(t.postId));

export async function hasOpenVideoTask(db: ContentDb, by: { postId?: number; videoId?: number }): Promise<VideoTask | null> {
  const post = by.postId !== undefined ? eq(t.postId, by.postId) : by.videoId !== undefined ? eq(t.postId, sql`(select post_id from videos where id = ${by.videoId})`) : null;
  if (!post) return null;
  const [row] = await db.select().from(t).where(and(post, isNull(t.doneAt)));
  return row ?? null;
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
    .where(or(eq(t.day, kstDay(now)), isNull(t.doneAt), gte(t.doneAt, kstDayStart(now))))
    .orderBy(desc(t.fresh), asc(t.day), asc(t.postId));
