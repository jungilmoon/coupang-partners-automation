// Step 13-1d: after QA, a passed video goes to YouTube (public) when the switch is on.
import { DISCLOSURE_TEXT, createSocialPost, saveSocialAccount, saveVideoScript, updateSocialPost } from "@repo/content";
import { schema, setAutomation } from "@repo/db";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { autoUploadAfterQa } from "./auto-upload";

const KEY = randomBytes(32);

describe("autoUploadAfterQa", () => {
  let db: TestDb;
  let videoId: number;
  const enqueueVideo = vi.fn(async () => {});
  const notify = vi.fn(async () => {});
  const deps = () => ({ db, now: () => NOW, enqueueVideo, notify, siteHost: "cashpick.kr" });

  beforeEach(async () => {
    enqueueVideo.mockClear();
    notify.mockClear();
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    ({ videoId } = await saveVideoScript(db, {
      postId,
      script: {
        hook: "에어프라이어 고르기 전에",
        scenes: [
          { kind: "intro", narration: "처음 사는 분을 위해 정리했어요.", caption: "에어프라이어" },
          ...[1, 2, 3].map((productId) => ({ kind: "product" as const, productId, narration: "손질이 쉬워요.", caption: `상품 ${productId}` })),
          { kind: "summary", narration: "쓰임새부터 정하세요.", caption: "쓰임새부터" },
        ],
      },
      model: "m",
      now: NOW,
    }));
    await db.update(schema.videos).set({ status: "in_review", videoUrl: "videos/AAA/video.mp4" }).where(eq(schema.videos.id, videoId));
    await saveSocialAccount(db, { platform: "youtube", externalId: "UC1", accountName: "캐시픽", token: "1//r", expiresAt: null, key: KEY, now: NOW });
  });
  const posts = () => db.select().from(schema.socialPosts).where(eq(schema.socialPosts.videoId, videoId));

  it("does nothing while the switch is off", async () => {
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("off");
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(await posts()).toEqual([]);
  });

  it("queues a public YouTube upload for a QA-passed video, with the full text and 20 tags", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("queued");
    const [row] = await posts();
    expect(row).toMatchObject({ platform: "youtube", visibility: "public", status: "queued" });
    expect(row!.caption.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(row!.tags).toHaveLength(20);
    expect(enqueueVideo).toHaveBeenCalledWith("upload-youtube", { socialPostId: row!.id });
  });

  it("does not upload a video that failed QA or was not fully checked, and asks a person", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    for (const verdict of ["fail", "incomplete"] as const) {
      expect((await autoUploadAfterQa(deps(), { videoId, verdict, retried: false })).youtube).toBe("needs-review");
    }
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("waits for the automatic re-render's QA, never uploads twice, and needs a connected channel", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "fail", retried: true })).youtube).toBe("re-rendering");
    const id = await createSocialPost(db, { videoId, platform: "youtube", visibility: "public", title: "t", caption: DISCLOSURE_TEXT, tags: [], now: NOW });
    await updateSocialPost(db, id, { status: "published" });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("already-uploaded");
    // A private test upload counts too (2026-12-20): it is made public in YouTube Studio, not uploaded again.
    await db.update(schema.socialPosts).set({ visibility: "private" });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("already-uploaded");
    await db.delete(schema.socialPosts);
    const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    await db.update(schema.posts).set({ status: "unpublished" }).where(eq(schema.posts.id, video!.postId));
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("post-not-published");
    await db.update(schema.posts).set({ status: "published" }).where(eq(schema.posts.id, video!.postId));
    await db.delete(schema.socialAccounts);
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("no-channel");
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("queues Threads on its own switch, with the disclosure first and no title (13-2)", async () => {
    await saveSocialAccount(db, { platform: "threads", externalId: "1784", accountName: "cashpick.kr", token: "THAA", expiresAt: null, key: KEY, now: NOW });
    await setAutomation(db, { threadsAutoUpload: true });
    expect(await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).toEqual({ youtube: "off", threads: "queued", instagram: "off" });
    const [row] = await posts();
    expect(row).toMatchObject({ platform: "threads", visibility: "public", status: "queued", title: null });
    expect(row!.caption.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(enqueueVideo).toHaveBeenCalledWith("upload-threads", { socialPostId: row!.id });
  });

  it("with both switches on, queues both and asks a person only once for a failed video", async () => {
    await saveSocialAccount(db, { platform: "threads", externalId: "1784", accountName: "cashpick.kr", token: "THAA", expiresAt: null, key: KEY, now: NOW });
    await setAutomation(db, { youtubeAutoUpload: true, threadsAutoUpload: true });
    expect(await autoUploadAfterQa(deps(), { videoId, verdict: "fail", retried: false })).toEqual({ youtube: "needs-review", threads: "needs-review", instagram: "off" });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).toEqual({ youtube: "queued", threads: "queued", instagram: "off" });
    expect(enqueueVideo).toHaveBeenCalledTimes(2);
  });

  it("does not post to Threads twice", async () => {
    await saveSocialAccount(db, { platform: "threads", externalId: "1784", accountName: "cashpick.kr", token: "THAA", expiresAt: null, key: KEY, now: NOW });
    await setAutomation(db, { threadsAutoUpload: true });
    const id = await createSocialPost(db, { videoId, platform: "threads", visibility: "public", title: null, caption: DISCLOSURE_TEXT, tags: [], now: NOW });
    await updateSocialPost(db, id, { status: "published" });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).threads).toBe("already-uploaded");
    // A post the operator deleted is not put back by the switch.
    await updateSocialPost(db, id, { status: "deleted" });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).threads).toBe("already-uploaded");
  });

  it("queues an Instagram reel on its own switch: disclosure first, profile-link code, no title (13-3)", async () => {
    await saveSocialAccount(db, { platform: "instagram", externalId: "1785", accountName: "cashpick.kr", token: "IG", expiresAt: null, key: KEY, now: NOW });
    await setAutomation(db, { instagramAutoUpload: true });
    expect(await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).toEqual({ youtube: "off", threads: "off", instagram: "queued" });
    const [row] = await posts();
    expect(row).toMatchObject({ platform: "instagram", visibility: "public", status: "queued", title: null });
    expect(row!.caption.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(row!.caption).toContain("프로필 링크 → 코드");
    expect(enqueueVideo).toHaveBeenCalledWith("upload-instagram", { socialPostId: row!.id });
    // Marked deleted by the operator (removed in the Instagram app): not posted again.
    await updateSocialPost(db, row!.id, { status: "deleted" });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).instagram).toBe("already-uploaded");
  });

  it("holds every 5th QA-passed video for a person (sample review) and tells them once (step 15)", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    await db.insert(schema.settings).values({ id: 1, videoSampleSeq: 4 }).onConflictDoUpdate({ target: schema.settings.id, set: { videoSampleSeq: 4 } });
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("sample-review");
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(await posts()).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((notify.mock.calls[0] as unknown[])[0]).toMatch(/샘플 검수/);
    expect((notify.mock.calls[0] as unknown[])[1]).toContain(`/admin/videos/${videoId}`);
    const [v] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    expect(v!.sampleReviewAt).toEqual(NOW);
    // A second QA of the held video does not upload it or count again.
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("sample-review");
    expect((await db.select().from(schema.settings))[0]!.videoSampleSeq).toBe(5);
  });

  it("does not count a video that has nothing to upload toward the sample", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    await autoUploadAfterQa(deps(), { videoId, verdict: "fail", retried: false });
    const rows = await db.select().from(schema.settings);
    expect(rows[0]?.videoSampleSeq ?? 0).toBe(0);
  });

  it("skips while today's usage is near a cap (budget guard)", async () => {
    await setAutomation(db, { youtubeAutoUpload: true });
    await db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "youtube-upload", endpoint: "videos.insert", calledAt: NOW, status: "sent" })));
    expect((await autoUploadAfterQa(deps(), { videoId, verdict: "pass", retried: false })).youtube).toBe("budget-paused");
    expect(enqueueVideo).not.toHaveBeenCalled();
  });
});
