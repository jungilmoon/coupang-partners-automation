// YouTube Data API v3 (official) for finding reference Shorts (step 10). Metadata only: no video
// download, no thumbnails, no scraping. The key goes in the x-goog-api-key header, never the URL.
import { REFERENCE_DAILY_SEARCH_LIMIT, type ContentDb, type YoutubeVideoMeta } from "@repo/content";
import { z } from "zod";
import { readCache, recordCall, reserveDailyCall, writeCache } from "./usage";

const BASE = "https://www.googleapis.com/youtube/v3";

/** Our cap; the official quota is 10,000 units/day and one search costs 100. */
export const YOUTUBE_DAILY_SEARCH_LIMIT = REFERENCE_DAILY_SEARCH_LIMIT;
const SEARCH_CACHE_MS = 24 * 3_600_000;
const SEARCH_MAX_RESULTS = 25;
const PUBLISHED_WITHIN_MS = 365 * 86_400_000;

export class YoutubeApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YoutubeApiError";
  }
}

export interface YoutubeClient {
  /** Recent short videos for a keyword, most viewed first (cached 24h per keyword). */
  searchShorts(keyword: string): Promise<YoutubeVideoMeta[]>;
  getVideos(ids: string[]): Promise<YoutubeVideoMeta[]>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Seconds of an ISO 8601 duration such as PT1M5S; null when it cannot be read. */
export function parseIsoDuration(iso: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m || iso === "P" || iso === "PT") return null;
  const [d, h, min, s] = m.slice(1).map((v) => Number(v ?? 0));
  return d! * 86_400 + h! * 3_600 + min! * 60 + s!;
}

const searchSchema = z.object({ items: z.array(z.object({ id: z.object({ videoId: z.string().optional() }) })).default([]) });
const videosSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        snippet: z.object({ title: z.string(), channelTitle: z.string().default(""), publishedAt: z.string().optional() }),
        contentDetails: z.object({ duration: z.string() }),
        statistics: z.object({ viewCount: z.string().optional() }).default({}),
      }),
    )
    .default([]),
});

type CachedVideo = Omit<YoutubeVideoMeta, "publishedAt" | "fetchedAt"> & { publishedAt: string | null; fetchedAt: string };

export function createYoutubeClient({
  apiKey,
  db,
  fetch,
  now,
}: {
  apiKey: string | undefined;
  db: ContentDb;
  fetch: Fetch;
  now: () => Date;
}): YoutubeClient {
  async function get(endpoint: "search" | "videos", params: Record<string, string>): Promise<unknown> {
    const url = `${BASE}/${endpoint}?${new URLSearchParams(params)}`;
    const res = await fetch(url, { headers: { "x-goog-api-key": apiKey!, accept: "application/json" } });
    const body = (await res.json().catch(() => null)) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    } | null;
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason ?? "";
      const message = body?.error?.message ?? "";
      throw new YoutubeApiError(`YouTube API ${endpoint} failed: HTTP ${res.status} ${reason} ${message}`.trim());
    }
    return body;
  }

  function requireKey() {
    if (!apiKey) throw new Error("YOUTUBE_API_KEY is not set");
  }

  async function getVideos(ids: string[]): Promise<YoutubeVideoMeta[]> {
    requireKey();
    if (ids.length === 0) return [];
    await recordCall(db, { provider: "youtube", endpoint: "videos", now: now() });
    const body = videosSchema.parse(
      await get("videos", { part: "snippet,contentDetails,statistics", id: ids.slice(0, 50).join(","), maxResults: "50" }),
    );
    const out: YoutubeVideoMeta[] = [];
    for (const item of body.items) {
      const durationSec = parseIsoDuration(item.contentDetails.duration);
      if (durationSec === null) continue;
      out.push({
        videoId: item.id,
        title: item.snippet.title,
        channelTitle: item.snippet.channelTitle,
        durationSec,
        viewCount: Number(item.statistics.viewCount ?? 0) || 0,
        publishedAt: item.snippet.publishedAt ? new Date(item.snippet.publishedAt) : null,
      });
    }
    return out;
  }

  return {
    getVideos,
    async searchShorts(keyword) {
      requireKey();
      const at = now();
      const key = `youtube:search:${keyword}`;
      const cached = await readCache<CachedVideo[]>(db, key, at);
      if (cached) {
        return cached.map((v) => ({ ...v, publishedAt: v.publishedAt ? new Date(v.publishedAt) : null, fetchedAt: new Date(v.fetchedAt) }));
      }

      await reserveDailyCall(db, { provider: "youtube", endpoint: "search", limit: YOUTUBE_DAILY_SEARCH_LIMIT, now: at });
      const body = searchSchema.parse(
        await get("search", {
          part: "snippet",
          q: keyword,
          type: "video",
          videoDuration: "short",
          order: "viewCount",
          regionCode: "KR",
          relevanceLanguage: "ko",
          publishedAfter: new Date(at.getTime() - PUBLISHED_WITHIN_MS).toISOString(),
          maxResults: String(SEARCH_MAX_RESULTS),
        }),
      );
      const ids = body.items.map((i) => i.id.videoId).filter((id): id is string => !!id);
      const videos = (await getVideos(ids)).map((v) => ({ ...v, fetchedAt: at }));
      await writeCache(
        db,
        key,
        videos.map((v): CachedVideo => ({ ...v, publishedAt: v.publishedAt?.toISOString() ?? null, fetchedAt: at.toISOString() })),
        new Date(at.getTime() + SEARCH_CACHE_MS),
      );
      return videos;
    },
  };
}
