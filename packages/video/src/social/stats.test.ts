// Step 14: per-post stats from YouTube, Threads and Instagram (fake fetch only). Missing numbers are
// null (never 0) and a missing insights permission is a StatsPermissionError.
import { describe, expect, it, vi } from "vitest";
import { createInstagramClient } from "./instagram";
import { StatsPermissionError, parseInsights } from "./stats";
import { createThreadsClient } from "./threads";
import { createYoutubeUploader } from "./youtube";

const insightsBody = (pairs: Record<string, number>) => ({
  data: Object.entries(pairs).map(([name, value]) => ({ name, period: "lifetime", values: [{ value }], id: `x/${name}` })),
});

describe("parseInsights", () => {
  it("maps metric names, sums several into one field and leaves missing ones null", () => {
    expect(parseInsights(insightsBody({ views: 120, likes: 4, replies: 2, shares: 1, reposts: 3 }), { views: ["views"], likes: ["likes"], comments: ["replies"], shares: ["shares", "reposts"] })).toEqual({
      views: 120,
      likes: 4,
      comments: 2,
      shares: 4,
    });
    expect(parseInsights({ data: [] }, { views: ["views"], likes: ["likes"], comments: ["comments"], shares: ["shares"] })).toEqual({ views: null, likes: null, comments: null, shares: null });
  });
});

describe("Threads insights", () => {
  it("reads lifetime views, likes, replies and shares of a post", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(url);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer THAA");
      return Response.json(insightsBody({ views: 300, likes: 7, replies: 1, reposts: 0, shares: 2 }));
    });
    const t = createThreadsClient({ token: "THAA", userId: "1", fetch });
    expect(await t.insights("post-1")).toEqual({ views: 300, likes: 7, comments: 1, shares: 2 });
    expect(calls[0]).toBe("https://graph.threads.com/v1.0/post-1/insights?metric=views,likes,replies,reposts,shares");
  });

  it("turns a missing threads_manage_insights permission into StatsPermissionError", async () => {
    const fetch = vi.fn(async () => Response.json({ error: { message: "Application does not have permission for this action", code: 10 } }, { status: 403 }));
    const t = createThreadsClient({ token: "THAA", userId: "1", fetch });
    await expect(t.insights("post-1")).rejects.toBeInstanceOf(StatsPermissionError);
  });
});

describe("Instagram insights", () => {
  it("reads views, likes, comments and shares of a reel on graph.facebook.com", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      calls.push(url);
      return Response.json(insightsBody({ views: 50, likes: 3, comments: 1, shares: 0, saved: 2 }));
    });
    const ig = createInstagramClient({ token: "EAA", userId: "178", fetch });
    expect(await ig.insights("reel-1")).toEqual({ views: 50, likes: 3, comments: 1, shares: 0 });
    expect(calls[0]).toBe("https://graph.facebook.com/v27.0/reel-1/insights?metric=views,likes,comments,shares,saved");
  });

  it("an empty answer (data not ready yet) is all null, and a permission error is typed", async () => {
    const empty = createInstagramClient({ token: "EAA", userId: "178", fetch: vi.fn(async () => Response.json({ data: [] })) });
    expect(await empty.insights("reel-1")).toEqual({ views: null, likes: null, comments: null, shares: null });
    const denied = createInstagramClient({
      token: "EAA",
      userId: "178",
      fetch: vi.fn(async () => Response.json({ error: { message: "(#10) Application does not have permission", code: 10 } }, { status: 400 })),
    });
    await expect(denied.insights("reel-1")).rejects.toBeInstanceOf(StatsPermissionError);
  });
});

describe("YouTube statistics", () => {
  it("reads view, like and comment counts for up to 50 ids a call", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "ya29", expires_in: 3600 });
      const ids = new URL(url).searchParams.get("id")!.split(",");
      return Response.json({ items: ids.filter((id) => id !== "gone").map((id) => ({ id, statistics: { viewCount: "1200", likeCount: "30", commentCount: "4" } })) });
    });
    const yt = createYoutubeUploader({ clientId: "c", clientSecret: "s", refreshToken: "r", fetch });
    const ids = Array.from({ length: 51 }, (_, i) => `v${i}`).concat("gone");
    const stats = await yt.statistics(ids);
    expect(stats.get("v0")).toEqual({ views: 1200, likes: 30, comments: 4, shares: null });
    expect(stats.has("gone")).toBe(false);
    expect(calls.filter((u) => u.includes("/youtube/v3/videos?part=statistics"))).toHaveLength(2);
  });
});
