// Step 13-2: Threads client (fake fetch only). Video container with the AI label, waiting for
// FINISHED, publishing, the link reply, deleting, refreshing the 60-day token, Korean errors.
import { describe, expect, it, vi } from "vitest";
import { ThreadsError, createThreadsClient, describeThreadsError } from "./threads";

const TOKEN = "THAAtoken-secret-123";
const USER = "17841400000000001";

function fakeThreads({ statuses = ["IN_PROGRESS", "FINISHED"], errorMessage }: { statuses?: string[]; errorMessage?: string } = {}) {
  let polls = 0;
  const calls: { url: string; init?: RequestInit }[] = [];
  let created = 0;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.pathname === `/v1.0/${USER}/threads` && init?.method === "POST") return Response.json({ id: `container-${++created}` });
    if (u.pathname.startsWith("/v1.0/container-") && u.searchParams.get("fields") === "status,error_message") {
      const status = statuses[Math.min(polls++, statuses.length - 1)];
      return Response.json({ status, ...(errorMessage ? { error_message: errorMessage } : {}), id: "container-1" });
    }
    if (u.pathname === `/v1.0/${USER}/threads_publish`) {
      const body = new URLSearchParams(String(init?.body));
      return Response.json({ id: body.get("creation_id") === "container-1" ? "post-1" : "reply-1" });
    }
    if (u.pathname === "/v1.0/post-1" && u.searchParams.get("fields") === "permalink") return Response.json({ permalink: "https://www.threads.com/@cashpick/post/abc", id: "post-1" });
    if (u.pathname === "/v1.0/post-1" && init?.method === "DELETE") return Response.json({ success: true, deleted_id: "post-1" });
    if (u.pathname === "/refresh_access_token") return Response.json({ access_token: "THAAnew", token_type: "bearer", expires_in: 5183944 });
    return Response.json({ error: { message: `unknown ${url}`, code: 100 } }, { status: 400 });
  });
  return { fetch, calls };
}

const body = (c: { init?: RequestInit }) => new URLSearchParams(String(c.init?.body));

describe("Threads client", () => {
  it("creates a video container with the AI label, waits until it is FINISHED, publishes and returns the permalink", async () => {
    const g = fakeThreads();
    const sleep = vi.fn(async () => {});
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep });
    expect(await t.publishVideo({ videoUrl: "https://r2.example/video.mp4?sig=1", text: "글" })).toEqual({ id: "post-1", permalink: "https://www.threads.com/@cashpick/post/abc" });
    const create = body(g.calls[0]!);
    expect(Object.fromEntries(create)).toEqual({ media_type: "VIDEO", video_url: "https://r2.example/video.mp4?sig=1", text: "글", is_made_with_ai: "true" });
    expect(sleep).toHaveBeenCalled();
    expect(g.calls.find((c) => c.url.includes("threads_publish"))).toBeTruthy();
    // The token goes in a header, never in a URL.
    for (const c of g.calls) {
      expect(c.url).not.toContain(TOKEN);
      expect(new Headers(c.init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("explains a container that failed processing in Korean", async () => {
    const g = fakeThreads({ statuses: ["ERROR"], errorMessage: "INVALID_ASPEC_RATIO" });
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep: async () => {} });
    const err = await t.publishVideo({ videoUrl: "https://r2.example/v.mp4", text: "글" }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(ThreadsError);
    expect(describeThreadsError(err)).toMatch(/화면 비율/);
  });

  it("gives up after the wait runs out", async () => {
    const g = fakeThreads({ statuses: ["IN_PROGRESS"] });
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep: async () => {} });
    const err = await t.publishVideo({ videoUrl: "https://r2.example/v.mp4", text: "글" }).catch((e: Error) => e);
    expect(describeThreadsError(err)).toMatch(/처리/);
  });

  it("posts a text reply under the post", async () => {
    const g = fakeThreads();
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep: async () => {} });
    // A fresh client: the first container is the reply's.
    g.fetch.mockClear();
    const replyFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("threads_publish")) return Response.json({ id: "reply-1" });
      if (url.includes("fields=status")) return Response.json({ status: "FINISHED" });
      return g.fetch(url, init);
    });
    const r = createThreadsClient({ token: TOKEN, userId: USER, fetch: replyFetch, sleep: async () => {} });
    expect(await r.reply({ replyToId: "post-1", text: "링크" })).toBe("reply-1");
    const create = replyFetch.mock.calls.find(([u, i]) => String(u).endsWith(`/${USER}/threads`) && i?.method === "POST")!;
    expect(Object.fromEntries(new URLSearchParams(String(create[1]!.body)))).toEqual({ media_type: "TEXT", text: "링크", reply_to_id: "post-1" });
    void t;
  });

  it("deletes a post and refreshes the long-lived token", async () => {
    const g = fakeThreads();
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch: g.fetch, sleep: async () => {} });
    await t.deletePost("post-1");
    expect(g.calls.at(-1)!.init?.method).toBe("DELETE");
    expect(await t.refreshToken()).toEqual({ token: "THAAnew", expiresIn: 5183944 });
    const refresh = g.calls.at(-1)!;
    expect(new URL(refresh.url).searchParams.get("grant_type")).toBe("th_refresh_token");
    expect(new URL(refresh.url).searchParams.get("access_token")).toBe(TOKEN); // as Meta documents it
  });

  it("explains API errors in Korean without the token", async () => {
    const fetch = async () => Response.json({ error: { message: `Error validating access token ${TOKEN}`, type: "OAuthException", code: 190 } }, { status: 401 });
    const t = createThreadsClient({ token: TOKEN, userId: USER, fetch, sleep: async () => {} });
    const err = await t.deletePost("x").catch((e: Error) => e);
    expect(describeThreadsError(err)).toMatch(/다시 연결/);
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });
});
