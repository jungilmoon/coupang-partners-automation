// Step 13-3: upload-instagram job (PGlite + seed, fake Instagram client).
import { DISCLOSURE_TEXT, buildInstagramCaption, createSocialPost, listSocialPosts, saveSocialAccount, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { InstagramError, type InstagramClient } from "@repo/video";
import { and, count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { INSTAGRAM_DAILY_POSTS, runUploadInstagram, type InstagramDeps } from "./social-instagram";

const KEY = randomBytes(32);

function fakeInstagram(over: Partial<InstagramClient> = {}) {
  const ig = {
    reels: [] as { videoUrl: string; coverUrl: string; caption: string }[],
    comments: [] as { mediaId: string; text: string }[],
    async publishReel(i: { videoUrl: string; coverUrl: string; caption: string }) {
      ig.reels.push(i);
      return { id: "reel-1", permalink: "https://www.instagram.com/reel/abc/", note: null as string | null };
    },
    async comment(mediaId: string, text: string) {
      ig.comments.push({ mediaId, text });
      return "comment-1";
    },
    async insights() {
      return { views: null, likes: null, comments: null, shares: null };
    },
    ...over,
  };
  return ig;
}

describe("upload-instagram", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let ig: ReturnType<typeof fakeInstagram>;
  const usedTokens: string[] = [];
  const notes: string[] = [];

  const deps = (over: Partial<InstagramDeps> = {}): InstagramDeps => ({
    db,
    now: () => NOW,
    key: KEY,
    instagram: (token) => {
      usedTokens.push(token);
      return ig;
    },
    presign: (k) => `https://r2.example/${k}?sig=1`,
    siteHost: "cashpick.kr",
    notify: async (title) => void notes.push(title),
    ...over,
  });

  beforeEach(async () => {
    usedTokens.length = 0;
    notes.length = 0;
    ig = fakeInstagram();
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
    await saveSocialAccount(db, { platform: "instagram", externalId: "17841400000000002", accountName: "cashpick.kr", token: "EAAsystem", expiresAt: null, key: KEY, now: NOW });
  });

  const newPost = (caption = buildInstagramCaption({ script: { hook: "에어프라이어 고르기 전에", scenes: [{ kind: "intro", narration: "말", caption: "에어프라이어" }] }, code })) =>
    createSocialPost(db, { videoId, platform: "instagram", visibility: "public", title: null, caption, tags: [], now: NOW });
  const row = async (id: number) => (await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, id)))[0]!;
  const videoStatus = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.status;

  it("posts the reel with the video and the cover, stores the permalink, comments the /v address once and marks the video distributed", async () => {
    const id = await newPost();
    const detail = await runUploadInstagram(deps(), { socialPostId: id });
    expect(ig.reels).toHaveLength(1);
    expect(ig.reels[0]!.videoUrl).toBe("https://r2.example/videos/AAA/video.mp4?sig=1");
    expect(ig.reels[0]!.coverUrl).toBe(`https://r2.example/videos/${code}/cover.jpg?sig=1`);
    expect(ig.reels[0]!.caption.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(ig.comments).toEqual([{ mediaId: "reel-1", text: expect.stringContaining(`https://cashpick.kr/v/${code}`) }]);
    expect(ig.comments[0]!.text.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(await row(id)).toMatchObject({ status: "published", externalId: "reel-1", url: "https://www.instagram.com/reel/abc/", commentId: "comment-1", error: null });
    expect(await videoStatus()).toBe("distributed");
    expect(detail).toEqual({ socialPostId: id, videoId, public: 1 });
    expect(notes).toHaveLength(1);
    const usage = async (endpoint: string) =>
      Number((await db.select({ n: count() }).from(schema.apiUsage).where(and(eq(schema.apiUsage.provider, "instagram"), eq(schema.apiUsage.endpoint, endpoint))))[0]!.n);
    expect(await usage("publish")).toBe(1);
    expect(await usage("comment")).toBe(1);
  });

  it("refuses a second post when the video is already up (2026-12-20)", async () => {
    await runUploadInstagram(deps(), { socialPostId: await newPost() });
    const second = await newPost();
    await expect(runUploadInstagram(deps(), { socialPostId: second })).rejects.toThrow(/이미 인스타그램에 올라가/);
    expect(ig.reels).toHaveLength(1);
    expect(await row(second)).toMatchObject({ status: "failed" });
  });

  it("refuses a caption without the disclosure first, and needs a connected account", async () => {
    const id = await newPost("캡션만");
    await expect(runUploadInstagram(deps(), { socialPostId: id })).rejects.toThrow(/대가성/);
    expect(ig.reels).toEqual([]);
    await db.delete(schema.socialAccounts);
    const id2 = await newPost();
    await expect(runUploadInstagram(deps(), { socialPostId: id2 })).rejects.toThrow(/연결/);
    expect((await row(id2)).status).toBe("failed");
  });

  it("records a Korean reason when Instagram refuses, and a comment failure is only a note", async () => {
    ig = fakeInstagram({
      publishReel: async () => {
        throw new InstagramError(200, "ERROR", "container error");
      },
    });
    const id = await newPost();
    await expect(runUploadInstagram(deps(), { socialPostId: id })).rejects.toThrow();
    expect(await row(id)).toMatchObject({ status: "failed" });
    expect((await row(id)).error).toMatch(/처리하지 못했습니다/);

    ig = fakeInstagram({
      comment: async () => {
        throw new InstagramError(403, "10", "no permission");
      },
    });
    const id2 = await newPost();
    await runUploadInstagram(deps(), { socialPostId: id2 });
    expect(await row(id2)).toMatchObject({ status: "published", commentId: null });
    expect((await row(id2)).error).toMatch(/댓글/);
  });

  it("uses the stored system-user token as is (no refresh) and keeps the AI-label note", async () => {
    ig = fakeInstagram({ publishReel: async () => ({ id: "reel-1", permalink: null, note: "AI 생성 표시 없이 올렸습니다" }) });
    const id = await newPost();
    await runUploadInstagram(deps(), { socialPostId: id });
    expect(usedTokens).toEqual(["EAAsystem"]);
    expect(await row(id)).toMatchObject({ status: "published", externalId: "reel-1", error: "AI 생성 표시 없이 올렸습니다", commentId: "comment-1" });
  });

  it(`stops at ${INSTAGRAM_DAILY_POSTS} reels a day`, async () => {
    for (let i = 0; i < INSTAGRAM_DAILY_POSTS; i++) await db.insert(schema.apiUsage).values({ provider: "instagram", endpoint: "publish", calledAt: NOW, status: "sent" });
    const id = await newPost();
    await expect(runUploadInstagram(deps(), { socialPostId: id })).rejects.toThrow();
    expect(ig.reels).toEqual([]);
    expect((await row(id)).error).toMatch(/한도/);
    expect((await listSocialPosts(db, videoId))[0]!.status).toBe("failed");
  });
});
