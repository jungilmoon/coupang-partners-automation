// Step 13-1: upload-youtube job (PGlite + seed, memory R2, fake YouTube client).
import { DISCLOSURE_TEXT, createSocialPost, listSocialPosts, saveSocialAccount, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { YoutubeError, createMemoryStorage, type YoutubeUploader } from "@repo/video";
import { count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { runUpdateYoutube, runUploadYoutube } from "./social-youtube";

const KEY = randomBytes(32);

function fakeYoutube(fail?: Error, processing = "succeeded") {
  const yt = {
    uploads: [] as { privacy: string; title: string; tags: string[] }[],
    updates: [] as { id: string; title: string; tags: string[] }[],
    thumbs: 0,
    waits: 0,
    comments: [] as { id: string; text: string }[],
    async upload(i: { video: Buffer; title: string; description: string; tags: string[]; privacy: "private" | "public" }) {
      if (fail) throw fail;
      yt.uploads.push({ privacy: i.privacy, title: i.title, tags: i.tags });
      return { id: "abc123", url: "https://www.youtube.com/shorts/abc123" };
    },
    async waitForProcessing(_id: string, opts?: { beforeCall?: () => Promise<void> }) {
      await opts?.beforeCall?.();
      yt.waits++;
      return processing;
    },
    async setThumbnail() {
      yt.thumbs++;
    },
    async update(id: string, t: { title: string; description: string; tags: string[] }) {
      yt.updates.push({ id, title: t.title, tags: t.tags });
    },
    async statistics() {
      return new Map();
    },
    async comment(id: string, text: string) {
      yt.comments.push({ id, text });
      return `c-${yt.comments.length}`;
    },
  };
  return yt satisfies YoutubeUploader;
}

describe("runUploadYoutube", () => {
  let db: TestDb;
  let videoId: number;
  let storage: ReturnType<typeof createMemoryStorage>;

  beforeEach(async () => {
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    ({ videoId } = await saveVideoScript(db, {
      postId,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    }));
    const [v] = await db.update(schema.videos).set({ status: "in_review", videoUrl: "videos/AAA/video.mp4" }).where(eq(schema.videos.id, videoId)).returning();
    storage = createMemoryStorage();
    await storage.put(v!.videoUrl!, Buffer.alloc(100), "video/mp4");
    await storage.put(`videos/${v!.code}/cover.jpg`, Buffer.from([0xff, 0xd8]), "image/jpeg");
    await saveSocialAccount(db, { platform: "youtube", externalId: "UC1", accountName: "캐시픽", token: "1//r", expiresAt: null, key: KEY, now: NOW });
  });

  const newPost = (visibility: "private" | "public") =>
    createSocialPost(db, { videoId, platform: "youtube", visibility, title: "에어프라이어 #Shorts", caption: `${DISCLOSURE_TEXT}\n\n설명`, tags: ["쿠팡파트너스", "EZn"], now: NOW });
  const videoStatus = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.status;

  it("uploads privately in test mode, sets the cover, records the URL and leaves the video in review", async () => {
    const yt = fakeYoutube();
    const id = await newPost("private");
    const detail = await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.uploads).toEqual([{ privacy: "private", title: "에어프라이어 #Shorts", tags: ["쿠팡파트너스", "EZn"] }]);
    // The cover is set only after YouTube finished processing (it is ignored before that).
    expect(yt.waits).toBe(1);
    expect(yt.thumbs).toBe(1);
    expect(yt.comments).toEqual([]); // no link comment on a private test upload
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "published", url: "https://www.youtube.com/shorts/abc123" });
    expect(await videoStatus()).toBe("in_review");
    expect(detail).toEqual({ socialPostId: id, videoId, public: 0 });
    const [usage] = await db.select({ n: count() }).from(schema.apiUsage).where(eq(schema.apiUsage.provider, "youtube-upload"));
    expect(Number(usage!.n)).toBe(3); // the upload, one processing check and the thumbnail
  });

  // 2026-12-20: something already up on YouTube (private included) is never uploaded again.
  it("refuses a second upload when the video is already up on YouTube, private included", async () => {
    const yt = fakeYoutube();
    const first = await newPost("private");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: first });
    const second = await newPost("public");
    await expect(runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: second })).rejects.toThrow(/이미 유튜브에 올라가/);
    expect(yt.uploads).toHaveLength(1);
    expect((await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, second)))[0]).toMatchObject({ status: "failed" });
  });

  it("a public upload marks the video distributed and refreshes the public site (the /links player)", async () => {
    const id = await newPost("public");
    let revalidated = 0;
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(), key: KEY, revalidate: async () => void revalidated++ }, { socialPostId: id });
    expect(await videoStatus()).toBe("distributed");
    expect(revalidated).toBe(1);
  });

  const commentIdOf = async (id: number) => (await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, id)))[0]!.commentId;

  it("a public upload posts one link comment (disclosure, /v address) and an update does not post it again (13-1e)", async () => {
    const yt = fakeYoutube();
    const id = await newPost("public");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY, siteHost: "cashpick.kr" }, { socialPostId: id });
    expect(yt.comments).toHaveLength(1);
    expect(yt.comments[0]!.id).toBe("abc123");
    expect(yt.comments[0]!.text.startsWith(DISCLOSURE_TEXT)).toBe(true);
    const code = (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.code;
    expect(yt.comments[0]!.text).toContain(`https://cashpick.kr/v/${code}`);
    expect(await commentIdOf(id)).toBe("c-1");
    await runUpdateYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.comments).toHaveLength(1);
  });

  it("an update adds the link comment to a public video uploaded before 13-1e", async () => {
    const id = await newPost("public");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(), key: KEY }, { socialPostId: id });
    await db.update(schema.socialPosts).set({ commentId: null }).where(eq(schema.socialPosts.id, id));
    const yt = fakeYoutube();
    await runUpdateYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.comments).toHaveLength(1);
    expect(await commentIdOf(id)).toBe("c-1");
  });

  it("a comment failure does not fail the upload and leaves a note", async () => {
    const yt = fakeYoutube();
    yt.comment = async () => {
      throw new YoutubeError(403, "commentsDisabled", "comments disabled");
    };
    const id = await newPost("public");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    const row = (await listSocialPosts(db, videoId))[0]!;
    expect(row.status).toBe("published");
    expect(row.error).toMatch(/댓글/);
    expect(await commentIdOf(id)).toBeNull();
  });

  it("a thumbnail failure does not fail the upload", async () => {
    const yt = fakeYoutube();
    yt.setThumbnail = async () => {
      throw new YoutubeError(403, "forbidden", "verify the channel");
    };
    const id = await newPost("private");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "published" });
  });

  it("records a Korean reason when YouTube refuses, and needs a connected channel", async () => {
    const id = await newPost("private");
    await expect(
      runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(new YoutubeError(400, "invalid_grant", "revoked")), key: KEY }, { socialPostId: id }),
    ).rejects.toThrow();
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "failed" });
    expect((await listSocialPosts(db, videoId))[0]!.error).toMatch(/다시 연결/);

    await db.delete(schema.socialAccounts);
    const id2 = await newPost("private");
    await expect(runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(), key: KEY }, { socialPostId: id2 })).rejects.toThrow(/연결/);
  });

  it("refuses a description that does not open with the disclosure", async () => {
    const id = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "t", caption: "설명만", tags: [], now: NOW });
    const yt = fakeYoutube();
    await expect(runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id })).rejects.toThrow(/대가성/);
    expect(yt.uploads).toEqual([]);
  });

  it("notes when YouTube is still processing, so the cover can be set later with an update", async () => {
    const yt = fakeYoutube(undefined, "processing");
    const id = await newPost("private");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.thumbs).toBe(0);
    const row = (await listSocialPosts(db, videoId))[0]!;
    expect(row.status).toBe("published");
    expect(row.error).toMatch(/정보 업데이트/);
  });

  it("update-youtube sends the new title, description and tags to the same video and sets the cover", async () => {
    const id = await newPost("private");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(), key: KEY }, { socialPostId: id });
    await db.update(schema.socialPosts).set({ title: "새 제목 #Shorts", caption: `${DISCLOSURE_TEXT}\n\n대본 전체`, tags: ["쿠팡파트너스", "캐시픽"], status: "queued" }).where(eq(schema.socialPosts.id, id));
    const yt = fakeYoutube();
    await runUpdateYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.uploads).toEqual([]);
    expect(yt.updates).toEqual([{ id: "abc123", title: "새 제목 #Shorts", tags: ["쿠팡파트너스", "캐시픽"] }]);
    expect(yt.thumbs).toBe(1);
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "published", url: "https://www.youtube.com/shorts/abc123", error: null });
  });
});
