// Step 10: structure analyses of popular YouTube Shorts. Text only: we store the video ID, a few
// YouTube Data API fields (cleared after 30 days) and our own analysis. Never video files,
// thumbnails, frames or transcripts. This module has no network code; the worker's clients in
// @repo/video call YouTube and Gemini.
import { schema } from "@repo/db";
import { and, count, desc, eq, gte, isNotNull, like, lt } from "drizzle-orm";
import { z } from "zod";
import type { ContentDb } from "./db";

/** Our caps per KST day (official YouTube quota: 10,000 units, one search = 100 units). */
export const REFERENCE_DAILY_SEARCH_LIMIT = 20;
export const REFERENCE_DAILY_ANALYSIS_LIMIT = 30;

/** YouTube API Services policy: refresh or delete non-authorized API data within 30 days. */
export const REFERENCE_METADATA_TTL_DAYS = 30;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["www.youtube.com", "youtube.com", "m.youtube.com"]);

/** Video ID from https://(www.|m.)youtube.com/shorts/ID, /watch?v=ID or https://youtu.be/ID; else null. */
export function parseYoutubeVideoId(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  let id: string | null = null;
  if (u.hostname === "youtu.be") {
    id = u.pathname.split("/")[1] ?? null;
  } else if (YOUTUBE_HOSTS.has(u.hostname)) {
    const parts = u.pathname.split("/");
    if (parts[1] === "shorts") id = parts[2] ?? null;
    else if (u.pathname === "/watch") id = u.searchParams.get("v");
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

export const youtubeWatchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

const QUOTE_PAIRS: [string, string][] = [
  ['"', '"'],
  ["“", "”"],
  ["'", "'"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
];
const MAX_QUOTED_CHARS = 15;

/** The first quoted span longer than 15 characters (likely copied dialogue), or null. */
export function findLongQuote(text: string): string | null {
  for (const [open, close] of QUOTE_PAIRS) {
    let from = 0;
    for (;;) {
      const start = text.indexOf(open, from);
      if (start < 0) break;
      const end = text.indexOf(close, start + 1);
      if (end < 0) break;
      const inner = text.slice(start + 1, end);
      if ([...inner].length > MAX_QUOTED_CHARS) return inner;
      from = end + 1;
    }
  }
  return null;
}

const phrase = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => findLongQuote(s) === null, { message: "Do not quote dialogue; describe the format in your own words" });

/** The analysis we keep: format and structure only, in our own words. */
export const ReferenceAnalysisSchema = z.strictObject({
  hookType: phrase(40),
  hook: phrase(200),
  sceneCount: z.number().int().min(1).max(60),
  avgCutSec: z.number().positive().max(60),
  structure: z.array(z.strictObject({ role: phrase(40), seconds: z.number().min(0).max(180) })).min(1).max(12),
  subtitleStyle: phrase(200),
  highlightedFeatures: z.array(phrase(60)).max(8),
  cta: phrase(200),
  takeaways: z.array(phrase(150)).min(1).max(5),
});
export type ReferenceAnalysis = z.infer<typeof ReferenceAnalysisSchema>;

/** Fields we take from the YouTube Data API (videos.list). */
export interface YoutubeVideoMeta {
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number;
  viewCount: number;
  publishedAt: Date | null;
  /** When the data came from YouTube (a cached search result is older than the job). */
  fetchedAt?: Date;
}

export class ReferenceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReferenceInputError";
  }
}

const t = schema.videoReferences;

const metadataValues = (m: YoutubeVideoMeta, now: Date) => ({
  title: m.title,
  channelTitle: m.channelTitle,
  durationSec: m.durationSec,
  viewCount: m.viewCount,
  publishedAt: m.publishedAt,
  metadataFetchedAt: m.fetchedAt ?? now,
});

/** Registers a pasted YouTube URL (pending). An already stored video returns its row. */
export async function addManualReference(db: ContentDb, { url }: { url: string }): Promise<{ id: number; created: boolean }> {
  const videoId = parseYoutubeVideoId(url);
  if (!videoId) {
    throw new ReferenceInputError("유튜브 주소(https://www.youtube.com/shorts/…, https://youtu.be/…, https://www.youtube.com/watch?v=…)를 넣으세요.");
  }
  const [row] = await db
    .insert(t)
    .values({ youtubeVideoId: videoId, source: "manual" })
    .onConflictDoNothing({ target: t.youtubeVideoId })
    .returning({ id: t.id });
  if (row) return { id: row.id, created: true };
  const [existing] = await db.select({ id: t.id }).from(t).where(eq(t.youtubeVideoId, videoId));
  return { id: existing!.id, created: false };
}

/** Stores search results as pending references; videos already stored are skipped. Returns new ids. */
export async function insertSearchReferences(
  db: ContentDb,
  { keyword, videos, now }: { keyword: string; videos: YoutubeVideoMeta[]; now: Date },
): Promise<number[]> {
  const ids: number[] = [];
  for (const v of videos) {
    const [row] = await db
      .insert(t)
      .values({ youtubeVideoId: v.videoId, source: "search", keyword, ...metadataValues(v, now) })
      .onConflictDoNothing({ target: t.youtubeVideoId })
      .returning({ id: t.id });
    if (row) ids.push(row.id);
  }
  return ids;
}

export async function saveReferenceMetadata(db: ContentDb, id: number, meta: YoutubeVideoMeta, now: Date): Promise<void> {
  await db.update(t).set(metadataValues(meta, now)).where(eq(t.id, id));
}

/** Validates again before saving, so nothing outside the schema (e.g. a transcript) is stored. */
export async function markReferenceAnalyzed(
  db: ContentDb,
  id: number,
  { analysis, model, now }: { analysis: ReferenceAnalysis; model: string; now: Date },
): Promise<void> {
  const parsed = ReferenceAnalysisSchema.parse(analysis);
  await db.update(t).set({ status: "analyzed", analysis: parsed, model, error: null, analyzedAt: now }).where(eq(t.id, id));
}

export async function markReferenceFailed(db: ContentDb, id: number, error: string): Promise<void> {
  await db.update(t).set({ status: "failed", error: error.slice(0, 500) }).where(eq(t.id, id));
}

export async function resetReferenceForRetry(db: ContentDb, id: number): Promise<void> {
  await db.update(t).set({ status: "pending", error: null }).where(eq(t.id, id));
}

/** Clears YouTube API fields fetched more than 30 days ago. Keeps the video ID and our analysis. */
export async function purgeStaleReferenceMetadata(db: ContentDb, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - REFERENCE_METADATA_TTL_DAYS * 86_400_000);
  const rows = await db
    .update(t)
    .set({ title: null, channelTitle: null, durationSec: null, viewCount: null, publishedAt: null, metadataFetchedAt: null })
    .where(and(isNotNull(t.metadataFetchedAt), lt(t.metadataFetchedAt, cutoff)))
    .returning({ id: t.id });
  return rows.length;
}

export type ReferenceRow = typeof t.$inferSelect;

export async function getReference(db: ContentDb, id: number): Promise<ReferenceRow | null> {
  const [row] = await db.select().from(t).where(eq(t.id, id));
  return row ?? null;
}

export async function listReferences(db: ContentDb, { limit = 100 }: { limit?: number } = {}): Promise<ReferenceRow[]> {
  return db.select().from(t).orderBy(desc(t.createdAt), desc(t.id)).limit(limit);
}

/** 00:00 KST of the KST date of `now`. */
export function kstDayStart(now: Date): Date {
  const kst = new Date(now.getTime() + 9 * 3_600_000);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3_600_000);
}

/** Calls sent today (KST): YouTube searches and Gemini analyses, as recorded in api_usage. */
export async function referenceUsageToday(db: ContentDb, now: Date): Promise<{ searches: number; analyses: number }> {
  const since = kstDayStart(now);
  const n = async (provider: string, endpoint: string) => {
    const [row] = await db
      .select({ n: count() })
      .from(schema.apiUsage)
      .where(and(eq(schema.apiUsage.provider, provider), eq(schema.apiUsage.endpoint, endpoint), gte(schema.apiUsage.calledAt, since)));
    return row?.n ?? 0;
  };
  return { searches: await n("youtube", "search"), analyses: await n("gemini", "analyze") };
}

/** Deletes expired YouTube search cache rows (they hold titles, channels and view counts). */
export async function purgeExpiredYoutubeCache(db: ContentDb, now: Date): Promise<number> {
  const rows = await db
    .delete(schema.apiCache)
    .where(and(like(schema.apiCache.key, "youtube:%"), lt(schema.apiCache.expiresAt, now)))
    .returning({ key: schema.apiCache.key });
  return rows.length;
}
