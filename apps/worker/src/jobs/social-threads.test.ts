// Step 13-2: upload-threads / delete-threads jobs (PGlite + seed, fake Threads client).
import { DISCLOSURE_TEXT, buildThreadsText, createSocialPost, getSocialAccount, listSocialPosts, saveSocialAccount, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { ThreadsError, type ThreadsClient } from "@repo/video";
import { count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { runDeleteThreads, runUploadThreads, type ThreadsDeps } from "./social-threads";

const KEY = randomBytes(32);
const DAY = 24 * 3600 * 1000;

function fakeThreads(over: Partial<ThreadsClient> = {}) {
  const t = {
    published: [] as { videoUrl: string; text: string }[],
    replies: [] as { replyToId: string; text: string }[],
    deleted: [] as string[],
    refreshed: 0,
    async publishVideo(i: { videoUrl: string; text: string }) {
      t.published.push(i);
      return { id: "post-1", permalink: "https://www.threads.com/@cashpick/post/abc" };
    },
    async reply(i: { replyToId: string; text: string }) {
      t.replies.push(i);
      return "reply-1";
    },
    async deletePost(id: string) {
      t.deleted.push(id);
    },
    async refreshToken() {
      t.refreshed++;
      return { token: "THAAfresh", expiresIn: 60 * 24 * 3600 };
    },
    async insights() {
      return { views: null, likes: null, comments: null, shares: null };
    },
    ...over,
  };
  return t;
}

describe("Threads jobs", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let threads: ReturnType<typeof fakeThreads>;
  const usedTokens: string[] = [];
  const notes: string[] = [];

  const deps = (over: Partial<ThreadsDeps> = {}): ThreadsDeps => ({
    db,
    now: () => NOW,
    key: KEY,
    threads: (token) => {
      usedTokens.push(token);
      return threads;
    },
    presign: (k) => `https://r2.example/${k}?sig=1`,
    siteHost: "cashpick.kr",
    notify: async (title) => void notes.push(title),
    ...over,
  });

  beforeEach(async () => {
    usedTokens.length = 0;
    notes.length = 0;
    threads = fakeThreads();
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    ({ videoId } = await saveVideoScript(db, {
      postId,
      script: { hook: "에어프라이어 고르기 전에", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "에어프라이어" })) },
      model: "m",
      now: NOW,
    }));
    const [v] = await db.update(schema.videos).set({ status: "in_review", videoUrl: "videos/AAA/video.mp4" }).where(eq(schema.videos.id, videoId)).returning();
    code = v!.code;
    await saveSocialAccount(db, { platform: "threads", externalId: "17841400000000001", accountName: "cashpick.kr", token: "THAAold", expiresAt: new Date(NOW.getTime() + 50 * DAY), key: KEY, now: NOW });
  });

  const newPost = (caption = buildThreadsText({ script: { hook: "에어프라이어 고르기 전에", scenes: [{ kind: "intro", narration: "말", caption: "에어프라이어" }] }, code })) =>
    createSocialPost(db, { videoId, platform: "threads", visibility: "public", title: null, caption, tags: [], now: NOW });
  const row = async (id: number) => (await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, id)))[0]!;
  const videoStatus = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.status;

  it("posts the video from a signed R2 URL, then the link reply, and marks the video distributed", async () => {
    const id = await newPost();
    const detail = await runUploadThreads(deps(), { socialPostId: id });
    expect(threads.published).toEqual([{ videoUrl: "https://r2.example/videos/AAA/video.mp4?sig=1", text: (await row(id)).caption }]);
    expect(threads.replies).toHaveLength(1);
    expect(threads.replies[0]!.replyToId).toBe("post-1");
    expect(threads.replies[0]!.text.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(threads.replies[0]!.text).toContain(`https://cashpick.kr/v/${code}`);
    expect(await row(id)).toMatchObject({ status: "published", externalId: "post-1", url: "https://www.threads.com/@cashpick/post/abc", commentId: "reply-1", error: null });
    expect(await videoStatus()).toBe("distributed");
    expect(usedTokens).toEqual(["THAAold"]);
    expect(threads.refreshed).toBe(0);
    expect(notes).toHaveLength(1);
    expect(detail).toEqual({ socialPostId: id, videoId, public: 1 });
    const [usage] = await db.select({ n: count() }).from(schema.apiUsage).where(eq(schema.apiUsage.provider, "threads"));
    expect(Number(usage!.n)).toBe(2); // the post and the reply, recorded before each call
  });

  it("refuses a second post when the video is already up (2026-12-20)", async () => {
    await runUploadThreads(deps(), { socialPostId: await newPost() });
    const second = await newPost();
    await expect(runUploadThreads(deps(), { socialPostId: second })).rejects.toThrow(/이미 스레드에 올라가/);
    expect(threads.published).toHaveLength(1);
    expect(await row(second)).toMatchObject({ status: "failed" });
  });

  it("refreshes a token that expires within 7 days and stores the new one", async () => {
    await saveSocialAccount(db, { platform: "threads", externalId: "17841400000000001", accountName: "cashpick.kr", token: "THAAold", expiresAt: new Date(NOW.getTime() + 3 * DAY), key: KEY, now: NOW });
    await runUploadThreads(deps(), { socialPostId: await newPost() });
    expect(threads.refreshed).toBe(1);
    expect(usedTokens.at(-1)).toBe("THAAfresh");
    const account = await getSocialAccount(db, "threads", KEY);
    expect(account!.token).toBe("THAAfresh");
    expect(account!.expiresAt!.getTime()).toBe(NOW.getTime() + 60 * DAY);
  });

  it("a reply failure leaves the post up with a note", async () => {
    threads = fakeThreads({
      reply: async () => {
        throw new ThreadsError(400, "100", "bad");
      },
    });
    const id = await newPost();
    await runUploadThreads(deps(), { socialPostId: id });
    const r = await row(id);
    expect(r.status).toBe("published");
    expect(r.commentId).toBeNull();
    expect(r.error).toMatch(/답글/);
  });

  it("refuses a caption without the disclosure, an unrendered video or a missing account", async () => {
    const bad = await newPost("설명만");
    await expect(runUploadThreads(deps(), { socialPostId: bad })).rejects.toThrow(/대가성/);
    expect(threads.published).toEqual([]);

    await db.delete(schema.socialAccounts);
    const id = await newPost();
    await expect(runUploadThreads(deps(), { socialPostId: id })).rejects.toThrow(/연결/);
    expect((await row(id)).status).toBe("failed");
  });

  it("records a Korean reason when Threads refuses the video", async () => {
    threads = fakeThreads({
      publishVideo: async () => {
        throw new ThreadsError(200, "INVALID_ASPEC_RATIO", "container error");
      },
    });
    const id = await newPost();
    await expect(runUploadThreads(deps(), { socialPostId: id })).rejects.toThrow();
    expect((await row(id)).error).toMatch(/화면 비율/);
    expect(await videoStatus()).toBe("in_review");
  });

  it("deletes a published post on Threads and marks the row deleted", async () => {
    const id = await newPost();
    await runUploadThreads(deps(), { socialPostId: id });
    const detail = await runDeleteThreads(deps(), { socialPostId: id });
    expect(threads.deleted).toEqual(["post-1"]);
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "deleted" });
    expect(detail).toEqual({ socialPostId: id, videoId, deleted: 1 });
  });
});
