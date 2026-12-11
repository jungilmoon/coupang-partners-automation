// Step 10: YouTube Data API search client and Gemini analyzer. Fake fetch only; no real calls.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GEMINI_DAILY_ANALYSIS_LIMIT, GeminiApiError, createGeminiAnalyzer } from "./gemini";
import { DailyLimitError, kstDayStart } from "./usage";
import { YOUTUBE_DAILY_SEARCH_LIMIT, YoutubeApiError, createYoutubeClient, parseIsoDuration } from "./youtube";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-12-11T03:00:00Z"); // 12:00 KST
const KEY = "test-secret-key-123";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const SEARCH_BODY = { items: [{ id: { videoId: "aaaaaaaaaaa" } }, { id: { videoId: "bbbbbbbbbbb" } }] };
const VIDEOS_BODY = {
  items: [
    {
      id: "aaaaaaaaaaa",
      snippet: { title: "주방 정리 꿀팁", channelTitle: "채널A", publishedAt: "2026-11-01T00:00:00Z" },
      contentDetails: { duration: "PT45S" },
      statistics: { viewCount: "120000" },
    },
    {
      id: "bbbbbbbbbbb",
      snippet: { title: "긴 영상", channelTitle: "채널B", publishedAt: "2026-10-01T00:00:00Z" },
      contentDetails: { duration: "PT2M10S" },
      statistics: {},
    },
  ],
};

function youtubeFetch() {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search")) return json(SEARCH_BODY);
    if (url.pathname.endsWith("/videos")) return json(VIDEOS_BODY);
    return json({ error: { message: "not found" } }, 404);
  });
}

async function usageCount(db: TestDb, provider: string, endpoint: string) {
  const rows = await db
    .select()
    .from(schema.apiUsage)
    .where(and(eq(schema.apiUsage.provider, provider), eq(schema.apiUsage.endpoint, endpoint)));
  return rows.length;
}

async function fillUsage(db: TestDb, provider: string, endpoint: string, n: number, at: Date) {
  await db.insert(schema.apiUsage).values(Array.from({ length: n }, () => ({ provider, endpoint, status: "sent", calledAt: at })));
}

describe("kstDayStart", () => {
  it("is 00:00 KST of the KST date", () => {
    expect(kstDayStart(new Date("2026-12-11T03:00:00Z")).toISOString()).toBe("2026-12-10T15:00:00.000Z");
    // 2026-12-11 23:30 UTC is already 12-12 08:30 KST
    expect(kstDayStart(new Date("2026-12-11T23:30:00Z")).toISOString()).toBe("2026-12-11T15:00:00.000Z");
  });
});

describe("parseIsoDuration", () => {
  it.each([
    ["PT45S", 45],
    ["PT1M", 60],
    ["PT2M10S", 130],
    ["PT1H2M3S", 3723],
    ["P1DT1S", 86401],
    ["garbage", null],
  ])("%s → %s", (iso, sec) => {
    expect(parseIsoDuration(iso)).toBe(sec);
  });
});

describe("YouTube client", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("searches recent short videos by view count in Korea and returns metadata from videos.list", async () => {
    const fetch = youtubeFetch();
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch, now: () => NOW });
    const videos = await yt.searchShorts("주방 정리");

    expect(videos).toEqual([
      { videoId: "aaaaaaaaaaa", title: "주방 정리 꿀팁", channelTitle: "채널A", durationSec: 45, viewCount: 120000, publishedAt: new Date("2026-11-01T00:00:00Z"), fetchedAt: NOW },
      { videoId: "bbbbbbbbbbb", title: "긴 영상", channelTitle: "채널B", durationSec: 130, viewCount: 0, publishedAt: new Date("2026-10-01T00:00:00Z"), fetchedAt: NOW },
    ]);
    const search = new URL(String(fetch.mock.calls[0]![0]));
    expect(search.origin + search.pathname).toBe("https://www.googleapis.com/youtube/v3/search");
    expect(Object.fromEntries(search.searchParams)).toMatchObject({
      part: "snippet",
      q: "주방 정리",
      type: "video",
      videoDuration: "short",
      order: "viewCount",
      regionCode: "KR",
      relevanceLanguage: "ko",
      publishedAfter: "2025-12-11T03:00:00.000Z",
    });
    const videosReq = new URL(String(fetch.mock.calls[1]![0]));
    expect(videosReq.pathname).toBe("/youtube/v3/videos");
    expect(videosReq.searchParams.get("id")).toBe("aaaaaaaaaaa,bbbbbbbbbbb");
  });

  it("sends the API key in a header, never in the URL", async () => {
    const fetch = youtubeFetch();
    await createYoutubeClient({ apiKey: KEY, db, fetch, now: () => NOW }).searchShorts("텐트");
    for (const [input, init] of fetch.mock.calls) {
      expect(String(input)).not.toContain(KEY);
      expect(new Headers(init?.headers).get("x-goog-api-key")).toBe(KEY);
    }
  });

  it("records every call in api_usage and caches a keyword for 24 hours", async () => {
    const fetch = youtubeFetch();
    let t = NOW.getTime();
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch, now: () => new Date(t) });
    await yt.searchShorts("텐트");
    t += 23 * 3_600_000;
    const cached = await yt.searchShorts("텐트");
    expect(cached[0]!.fetchedAt?.toISOString()).toBe(NOW.toISOString()); // when it was really fetched
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await usageCount(db, "youtube", "search")).toBe(1);
    expect(await usageCount(db, "youtube", "videos")).toBe(1);

    t += 2 * 3_600_000;
    await yt.searchShorts("텐트");
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it(`refuses a search once ${YOUTUBE_DAILY_SEARCH_LIMIT} searches were sent today (KST) without calling the API`, async () => {
    await fillUsage(db, "youtube", "search", YOUTUBE_DAILY_SEARCH_LIMIT, new Date("2026-12-10T16:00:00Z"));
    const fetch = youtubeFetch();
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch, now: () => NOW });
    await expect(yt.searchShorts("텐트")).rejects.toBeInstanceOf(DailyLimitError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("counts only today's searches: yesterday's (KST) do not block", async () => {
    await fillUsage(db, "youtube", "search", YOUTUBE_DAILY_SEARCH_LIMIT, new Date("2026-12-10T14:00:00Z")); // 12-10 23:00 KST
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch: youtubeFetch(), now: () => NOW });
    await expect(yt.searchShorts("텐트")).resolves.toHaveLength(2);
  });

  it("getVideos fetches metadata for given ids", async () => {
    const fetch = youtubeFetch();
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch, now: () => NOW });
    const [v] = await yt.getVideos(["aaaaaaaaaaa"]);
    expect(v).toMatchObject({ videoId: "aaaaaaaaaaa", durationSec: 45 });
    expect(await usageCount(db, "youtube", "videos")).toBe(1);
  });

  it("throws YoutubeApiError with the reason and without the key on an HTTP error", async () => {
    const fetch = vi.fn(async () => json({ error: { code: 403, message: "quota exceeded", errors: [{ reason: "quotaExceeded" }] } }, 403));
    const yt = createYoutubeClient({ apiKey: KEY, db, fetch, now: () => NOW });
    const err = (await yt.searchShorts("텐트").catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(YoutubeApiError);
    expect(err.message).toContain("403");
    expect(err.message).toContain("quotaExceeded");
    expect(err.message).not.toContain(KEY);
  });

  it("refuses to run without an API key", async () => {
    const yt = createYoutubeClient({ apiKey: "", db, fetch: youtubeFetch(), now: () => NOW });
    await expect(yt.searchShorts("텐트")).rejects.toThrow(/YOUTUBE_API_KEY/);
  });
});

const ANALYSIS = {
  hookType: "문제 제기",
  hook: "첫 2초에 어질러진 싱크대를 보여 준다.",
  sceneCount: 6,
  avgCutSec: 2.5,
  structure: [{ role: "문제", seconds: 3 }],
  subtitleStyle: "가운데 큰 흰 글씨",
  highlightedFeatures: ["접이식"],
  cta: "마지막에 프로필 링크 안내",
  takeaways: ["불편을 먼저 보여 준다."],
};

function geminiFetch(body: unknown = { candidates: [{ content: { parts: [{ text: JSON.stringify(ANALYSIS) }] } }] }, status = 200) {
  return vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => json(body, status));
}

describe("Gemini analyzer", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("sends only the YouTube URL (file_uri) and a prompt, with the key in a header, and returns the validated analysis", async () => {
    const fetch = geminiFetch();
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "gemini-test", db, fetch, now: () => NOW });
    expect(analyzer.model).toBe("gemini-test");
    await expect(analyzer.analyze("aaaaaaaaaaa")).resolves.toEqual(ANALYSIS);

    const [input, init] = fetch.mock.calls[0]!;
    expect(String(input)).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
    expect(String(input)).not.toContain(KEY);
    expect(new Headers(init!.headers).get("x-goog-api-key")).toBe(KEY);
    const body = JSON.parse(String(init!.body));
    const parts = body.contents[0].parts;
    expect(parts[0]).toEqual({ file_data: { file_uri: "https://www.youtube.com/watch?v=aaaaaaaaaaa" } });
    expect(typeof parts[1].text).toBe("string");
    expect(parts[1].text).toContain("대사");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(await usageCount(db, "gemini", "analyze")).toBe(1);
  });

  it("accepts JSON wrapped in a code fence", async () => {
    const fetch = geminiFetch({ candidates: [{ content: { parts: [{ text: "```json\n" + JSON.stringify(ANALYSIS) + "\n```" }] } }] });
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    await expect(analyzer.analyze("aaaaaaaaaaa")).resolves.toEqual(ANALYSIS);
  });

  it("rejects output that does not match the analysis schema (e.g. quoted dialogue)", async () => {
    const bad = { ...ANALYSIS, hook: "\"이거 하나면 주방 정리가 끝납니다 여러분\"이라고 말한다" };
    const fetch = geminiFetch({ candidates: [{ content: { parts: [{ text: JSON.stringify(bad) }] } }] });
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    await expect(analyzer.analyze("aaaaaaaaaaa")).rejects.toThrow();
  });

  it(`refuses after ${GEMINI_DAILY_ANALYSIS_LIMIT} analyses today without calling the API`, async () => {
    await fillUsage(db, "gemini", "analyze", GEMINI_DAILY_ANALYSIS_LIMIT, new Date("2026-12-10T16:00:00Z"));
    const fetch = geminiFetch();
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    await expect(analyzer.analyze("aaaaaaaaaaa")).rejects.toBeInstanceOf(DailyLimitError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("throws GeminiApiError with status and message, without the key", async () => {
    const fetch = geminiFetch({ error: { code: 400, status: "INVALID_ARGUMENT", message: "video is private" } }, 400);
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    const err = (await analyzer.analyze("aaaaaaaaaaa").catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(GeminiApiError);
    expect(err.message).toContain("INVALID_ARGUMENT");
    expect(err.message).toContain("video is private");
    expect(err.message).not.toContain(KEY);
  });

  it("throws when the response has no text (e.g. blocked)", async () => {
    const fetch = geminiFetch({ candidates: [{ finishReason: "SAFETY" }] });
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    await expect(analyzer.analyze("aaaaaaaaaaa")).rejects.toBeInstanceOf(GeminiApiError);
  });

  it("refuses an invalid video id without calling the API", async () => {
    const fetch = geminiFetch();
    const analyzer = createGeminiAnalyzer({ apiKey: KEY, model: "m", db, fetch, now: () => NOW });
    await expect(analyzer.analyze("../../evil")).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
