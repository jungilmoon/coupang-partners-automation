// Step 14: platform numbers per social post (one snapshot per KST day) and /v landing visits
// (a bare count per video and day: no IP, user agent or cookie is stored).
import { schema } from "@repo/db";
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { ContentDb } from "./db";
import { normalizeVideoCode } from "./videos";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const kstDate = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

/** Platforms whose numbers the daily job reads from an API. */
export const STATS_API_PLATFORMS = ["youtube", "threads", "instagram"] as const;
export type StatsApiPlatform = (typeof STATS_API_PLATFORMS)[number];
/** Platforms whose numbers the operator types in (no API). */
export const MANUAL_STATS_PLATFORMS = ["tiktok", "naver_clip"] as const;

export interface StatValues {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

const p = schema.socialPosts;

/** Public, published posts of the last `days` days that have a platform id (what the job reads). */
export async function listStatTargets(db: ContentDb, { now, days = 60 }: { now: Date; days?: number }) {
  return db
    .select({ id: p.id, platform: p.platform, externalId: p.externalId })
    .from(p)
    .where(
      and(
        inArray(p.platform, [...STATS_API_PLATFORMS]),
        eq(p.visibility, "public"),
        eq(p.status, "published"),
        isNotNull(p.externalId),
        gte(sql`coalesce(${p.publishedAt}, ${p.createdAt})`, new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()),
      ),
    )
    .orderBy(p.id) as Promise<{ id: number; platform: StatsApiPlatform; externalId: string }[]>;
}

/** Today's (KST) snapshot of one post; a later run the same day replaces it. */
export async function saveSocialStats(db: ContentDb, { socialPostId, stats, now }: { socialPostId: number; stats: StatValues; now: Date }) {
  const values = { socialPostId, date: kstDate(now), ...stats, fetchedAt: now };
  await db
    .insert(schema.socialPostStats)
    .values(values)
    .onConflictDoUpdate({
      target: [schema.socialPostStats.socialPostId, schema.socialPostStats.date],
      set: { views: stats.views, likes: stats.likes, comments: stats.comments, shares: stats.shares, fetchedAt: now },
    });
}

export class ManualStatsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManualStatsError";
  }
}

/** TikTok / Naver Clip views typed in on /admin/distribution (no API for those). */
export async function recordManualStats(db: ContentDb, { socialPostId, views, now }: { socialPostId: number; views: number; now: Date }) {
  if (!Number.isInteger(views) || views < 0 || views > 1_000_000_000) throw new ManualStatsError("조회수는 0 이상의 정수로 넣으세요.");
  const [post] = await db.select({ platform: p.platform, status: p.status }).from(p).where(eq(p.id, socialPostId));
  if (!post || !(MANUAL_STATS_PLATFORMS as readonly string[]).includes(post.platform)) throw new ManualStatsError("틱톡·네이버 클립 기록에만 조회수를 직접 넣을 수 있습니다.");
  if (post.status !== "published") throw new ManualStatsError("올렸어요로 기록한 게시물에만 조회수를 넣을 수 있습니다.");
  await saveSocialStats(db, { socialPostId, stats: { views, likes: null, comments: null, shares: null }, now });
}

/** The newest snapshot of each post (for the distribution screen). */
export async function latestStatsByPost(db: ContentDb, socialPostIds: number[]): Promise<Map<number, StatValues & { date: string }>> {
  if (socialPostIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([schema.socialPostStats.socialPostId], {
      socialPostId: schema.socialPostStats.socialPostId,
      date: schema.socialPostStats.date,
      views: schema.socialPostStats.views,
      likes: schema.socialPostStats.likes,
      comments: schema.socialPostStats.comments,
      shares: schema.socialPostStats.shares,
    })
    .from(schema.socialPostStats)
    .where(inArray(schema.socialPostStats.socialPostId, socialPostIds))
    .orderBy(schema.socialPostStats.socialPostId, sql`${schema.socialPostStats.date} desc`);
  return new Map(rows.map(({ socialPostId, ...r }) => [socialPostId, r]));
}

/**
 * One /v visit (the landing beacon). Unknown or malformed codes are ignored (returns false);
 * a video of an unpublished guide is ignored too, like the page itself.
 */
export async function recordVideoVisit(db: ContentDb, { code, now }: { code: string; now: Date }): Promise<boolean> {
  const normalized = normalizeVideoCode(code);
  if (!normalized) return false;
  const [video] = await db
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .innerJoin(schema.posts, eq(schema.posts.id, schema.videos.postId))
    .where(and(eq(schema.videos.code, normalized), eq(schema.posts.status, "published")));
  if (!video) return false;
  await db
    .insert(schema.videoVisits)
    .values({ videoId: video.id, date: kstDate(now), count: 1 })
    .onConflictDoUpdate({
      target: [schema.videoVisits.videoId, schema.videoVisits.date],
      set: { count: sql`${schema.videoVisits.count} + 1` },
    });
  return true;
}

/**
 * Per API platform: how many public published posts there are and how many have any numbers.
 * Posts without numbers a day after the daily run usually mean a missing insights permission.
 */
export async function statsCoverage(db: ContentDb) {
  const rows = await db
    .select({
      platform: p.platform,
      posts: sql<number>`count(distinct ${p.id})::int`,
      withStats: sql<number>`count(distinct ${schema.socialPostStats.socialPostId})::int`,
    })
    .from(p)
    .leftJoin(schema.socialPostStats, eq(schema.socialPostStats.socialPostId, p.id))
    .where(and(inArray(p.platform, [...STATS_API_PLATFORMS]), eq(p.visibility, "public"), eq(p.status, "published")))
    .groupBy(p.platform);
  return new Map(rows.map((r) => [r.platform as StatsApiPlatform, { posts: Number(r.posts), withStats: Number(r.withStats) }]));
}
