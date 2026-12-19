// Step 13-3: Instagram Reels client (fake fetch only). Reel container with the cover and the AI
// label (retried once without it if refused), waiting for FINISHED, publishing, the address comment.
import { describe, expect, it, vi } from "vitest";
import { InstagramError, createInstagramClient, describeInstagramError } from "./instagram";

const TOKEN = "EAAsystem-token-secret-123";
const USER = "17841400000000002";

function fakeInstagram({ statuses = ["IN_PROGRESS", "FINISHED"], refuseAiLabel = false }: { statuses?: string[]; refuseAiLabel?: boolean } = {}) {
  let polls = 0;
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.origin !== "https://graph.facebook.com") return Response.json({ error: { message: `wrong host ${url}`, code: 100 } }, { status: 400 });
    if (u.pathname === `/v27.0/${USER}/media` && init?.method === "POST") {
      if (refuseAiLabel && new URLSearchParams(String(init.body)).has("is_ai_generated")) {
        return Response.json({ error: { message: "(#100) Param is_ai_generated is not supported", code: 100 } }, { status: 400 });
      }
      return Response.json({ id: "container-1" });
    }
    if (u.pathname === "/v27.0/container-1" && u.searchParams.get("fields") === "status_code") {
      return Response.json({ status_code: statuses[Math.min(polls++, statuses.length - 1)], id: "container-1" });
    }
    if (u.pathname === `/v27.0/${USER}/media_publish`) return Response.json({ id: "reel-1" });
    if (u.pathname === "/v27.0/reel-1" && u.searchParams.get("fields") === "permalink") return Response.json({ permalink: "https://www.instagram.com/reel/abc/", id: "reel-1" });
    if (u.pathname === "/v27.0/reel-1/comments" && init?.method === "POST") return Response.json({ id: "comment-1" });
    return Response.json({ error: { message: `unknown ${url}`, code: 100 } }, { status: 400 });
  });
  return { fetch, calls };
}

const form = (c: { init?: RequestInit }) => Object.fromEntries(new URLSearchParams(String(c.init?.body)));

describe("Instagram client", () => {
  it("creates a reel container with the cover, feed sharing and the AI label, waits for FINISHED, publishes and returns the permalink", async () => {
    const g = fakeInstagram();
    const sleep = vi.fn(async () => {});
    const ig = createInstagramClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep });
    expect(await ig.publishReel({ videoUrl: "https://r2.example/video.mp4?sig=1", coverUrl: "https://r2.example/cover.jpg?sig=2", caption: "캡션" })).toEqual({
      id: "reel-1",
      permalink: "https://www.instagram.com/reel/abc/",
      note: null,
    });
    expect(form(g.calls[0]!)).toEqual({
      media_type: "REELS",
      video_url: "https://r2.example/video.mp4?sig=1",
      cover_url: "https://r2.example/cover.jpg?sig=2",
      caption: "캡션",
      share_to_feed: "true",
      is_ai_generated: "true",
    });
    expect(sleep).toHaveBeenCalled();
    expect(form(g.calls.find((c) => c.url.includes("media_publish"))!)).toEqual({ creation_id: "container-1" });
    // The token goes in a header, never in a URL.
    for (const c of g.calls) {
      expect(c.url).not.toContain(TOKEN);
      expect(new Headers(c.init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("explains a container that failed processing, and gives up after the wait runs out", async () => {
    const failed = createInstagramClient({ token: TOKEN, userId: USER, fetch: fakeInstagram({ statuses: ["ERROR"] }).fetch, sleep: async () => {} });
    const err = await failed.publishReel({ videoUrl: "v", coverUrl: "c", caption: "x" }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(InstagramError);
    expect(describeInstagramError(err)).toMatch(/처리하지 못했습니다/);
    const slow = createInstagramClient({ token: TOKEN, userId: USER, fetch: fakeInstagram({ statuses: ["IN_PROGRESS"] }).fetch, sleep: async () => {}, maxWaitMs: 30_000, intervalMs: 15_000 });
    const timeout = await slow.publishReel({ videoUrl: "v", coverUrl: "c", caption: "x" }).catch((e: Error) => e);
    expect(describeInstagramError(timeout)).toMatch(/5분/);
  });

  it("posts a comment on the reel and returns its id", async () => {
    const g = fakeInstagram();
    const ig = createInstagramClient({ token: TOKEN, userId: USER, fetch: g.fetch });
    expect(await ig.comment("reel-1", "주소 댓글")).toBe("comment-1");
    expect(form(g.calls.at(-1)!)).toEqual({ message: "주소 댓글" });
  });

  it("posts once more without the AI label when Instagram refuses it, and leaves a note", async () => {
    const g = fakeInstagram({ refuseAiLabel: true });
    const ig = createInstagramClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep: async () => {} });
    const r = await ig.publishReel({ videoUrl: "v", coverUrl: "c", caption: "x" });
    expect(r.id).toBe("reel-1");
    expect(r.note).toMatch(/AI/);
    const creates = g.calls.filter((c) => c.url.endsWith(`/v27.0/${USER}/media`));
    expect(creates).toHaveLength(2);
    expect(form(creates[1]!)).not.toHaveProperty("is_ai_generated");
  });

  it("explains API errors in Korean without the token", async () => {
    const fetch = async () => Response.json({ error: { message: `Error validating access token ${TOKEN}`, code: 190 } }, { status: 400 });
    const ig = createInstagramClient({ token: TOKEN, userId: USER, fetch });
    const err = await ig.comment("reel-1", "x").catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(TOKEN);
    expect(describeInstagramError(err)).toMatch(/다시 연결/);
  });
});
