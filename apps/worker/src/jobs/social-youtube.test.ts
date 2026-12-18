// Step 13-1: upload-youtube job (PGlite + seed, memory R2, fake YouTube client).
import { DISCLOSURE_TEXT, createSocialPost, listSocialPosts, saveSocialAccount, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { YoutubeError, createMemoryStorage, type YoutubeUploader } from "@repo/video";
import { count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { runUploadYoutube } from "./social-youtube";

const KEY = randomBytes(32);

function fakeYoutube(fail?: Error): YoutubeUploader & { uploads: { privacy: string; title: string }[]; thumbs: number } {
  const yt = {
    uploads: [] as { privacy: string; title: string }[],
    thumbs: 0,
    async upload(i: { video: Buffer; title: string; description: string; privacy: "private" | "public" }) {
      if (fail) throw fail;
      yt.uploads.push({ privacy: i.privacy, title: i.title });
      return { id: "abc123", url: "https://www.youtube.com/shorts/abc123" };
    },
    async setThumbnail() {
      yt.thumbs++;
    },
  };
  return yt;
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
    createSocialPost(db, { videoId, platform: "youtube", visibility, title: "에어프라이어 #Shorts", caption: `${DISCLOSURE_TEXT}\n\n설명`, now: NOW });
  const videoStatus = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.status;

  it("uploads privately in test mode, sets the cover, records the URL and leaves the video in review", async () => {
    const yt = fakeYoutube();
    const id = await newPost("private");
    const detail = await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id });
    expect(yt.uploads).toEqual([{ privacy: "private", title: "에어프라이어 #Shorts" }]);
    expect(yt.thumbs).toBe(1);
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ status: "published", url: "https://www.youtube.com/shorts/abc123" });
    expect(await videoStatus()).toBe("in_review");
    expect(detail).toEqual({ socialPostId: id, videoId, public: 0 });
    const [usage] = await db.select({ n: count() }).from(schema.apiUsage).where(eq(schema.apiUsage.provider, "youtube-upload"));
    expect(Number(usage!.n)).toBe(2); // the upload and the thumbnail
  });

  it("a public upload marks the video distributed", async () => {
    const id = await newPost("public");
    await runUploadYoutube({ db, now: () => NOW, storage, youtube: () => fakeYoutube(), key: KEY }, { socialPostId: id });
    expect(await videoStatus()).toBe("distributed");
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
    const id = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "t", caption: "설명만", now: NOW });
    const yt = fakeYoutube();
    await expect(runUploadYoutube({ db, now: () => NOW, storage, youtube: () => yt, key: KEY }, { socialPostId: id })).rejects.toThrow(/대가성/);
    expect(yt.uploads).toEqual([]);
  });
});
