// The day's videos (2027-01-01): every post published today is worked on until its video is made and
// uploaded, older posts never start by themselves, and no script or photo problem stops a video.
import { AD_BACKUP_MODEL, VideoScriptError, VideoScriptSchema, addVideoTasks, holdVideos, type LlmClient } from "@repo/content";
import { schema, setAutomation } from "@repo/db";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockLlm } from "../llm";
import { runVideoJob } from "../runner";
import { createSeededDb, makeDeps, postBySlug, productIdsOfPost, schedulePost, withProductPhotos, type TestDb } from "../test-helpers";
import { runDailyVideos } from "./daily-videos";
import { runPublishScheduled } from "./index";
import { refreshProductPhotos } from "./price-check";
import { videoLabel } from "./shared";
import { RENDER_WAITING } from "./video-render";
import { runGenerateVideoScript } from "./video-script";

const at = (kst: string, day = "2026-11-27") => new Date(`${day}T${kst}:00+09:00`);
const EARBUDS = "wireless-earbuds-guide";

describe("the day's videos", () => {
  let db: TestDb;
  let fryer: number;
  let photos: Awaited<ReturnType<typeof withProductPhotos>>;
  const enqueueVideo = vi.fn(async (_name: string, _payload: object) => {});
  const notify = vi.fn(async (_title: string, _detail: string) => {});
  beforeEach(async () => {
    db = await createSeededDb();
    fryer = (await postBySlug(db, "air-fryer-guide")).id;
    photos = await withProductPhotos(db, fryer);
    enqueueVideo.mockClear();
    notify.mockClear();
    await setAutomation(db, { videoAutoCreate: true });
  });
  const run = (now: Date, busy = false) => runDailyVideos({ ...makeDeps(db, { now }), enqueueVideo, notify, videoQueueBusy: async () => busy });
  const task = async () => (await db.select().from(schema.videoTasks).where(eq(schema.videoTasks.postId, fryer)))[0]!;
  const add = (fresh = true, now = at("10:00")) => addVideoTasks(db, { posts: [{ postId: fryer, fresh }], now });
  const script = (over: object = {}) => runGenerateVideoScript({ db, llm: createMockLlm(), now: () => at("10:01"), fetch: photos, notify, ...over }, { postId: fryer, daily: true });
  const video = async () => (await db.select().from(schema.videos).where(eq(schema.videos.postId, fryer)))[0]!;
  const setVideo = (v: Partial<typeof schema.videos.$inferInsert>) => db.update(schema.videos).set(v).where(eq(schema.videos.postId, fryer));

  it("does not touch posts published before the switch was on", async () => {
    expect(await run(at("10:00"))).toBe(0);
    expect(enqueueVideo).not.toHaveBeenCalled();
  });

  it("does nothing while the switch is off", async () => {
    await add();
    await setAutomation(db, { videoAutoCreate: false });
    expect(await run(at("10:00"))).toBeNull();
    expect(enqueueVideo).not.toHaveBeenCalled();
  });

  it("writes a new publication down, and tries again when the first try came to nothing", async () => {
    await schedulePost(db, (await postBySlug(db, EARBUDS)).id, at("10:00"));
    const deps = (now: Date) => ({ ...makeDeps(db, { now }), enqueueVideo, notify });
    expect(await runPublishScheduled(deps(at("10:00")))).toMatchObject({ published: 1, videosQueued: 1 });
    expect(await runPublishScheduled(deps(at("10:30")))).toMatchObject({ published: 0, videosQueued: 1 });
    expect(enqueueVideo).toHaveBeenCalledTimes(2);
  });

  it("waits while the video queue is busy, so no step is queued twice", async () => {
    await add();
    expect(await run(at("10:30"), true)).toBe(0);
    expect(enqueueVideo).not.toHaveBeenCalled();
  });

  it("takes a stopped video up at the step it stopped at, further apart each time", async () => {
    await add();
    await script();
    const { id } = await video();
    await run(at("10:30"));
    expect(enqueueVideo.mock.calls).toEqual([["generate-video-voice", { videoId: id }]]);
    await run(at("11:00"));
    await run(at("11:30")); // an hour after the second try
    expect(enqueueVideo).toHaveBeenCalledTimes(2);
    await run(at("12:00"));
    expect(enqueueVideo).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(1);
    // The next step starts at once.
    await setVideo({ voiceUrl: "videos/AAA/voice.wav", voiceJson: {} });
    await run(at("12:30"));
    expect(enqueueVideo).toHaveBeenLastCalledWith("render-video", { videoId: id });
  });

  it("leaves a render that waits for a free limit alone until nine, then finishes without waiting", async () => {
    await add();
    await script();
    await setVideo({ voiceUrl: "videos/AAA/voice.wav", voiceJson: {}, error: `${RENDER_WAITING} (한도)` });
    expect(await run(at("20:30"))).toBe(0);
    expect(await run(at("21:00"))).toBe(1);
    expect(enqueueVideo).toHaveBeenCalledWith("render-video", { videoId: (await video()).id, settle: true });
  });

  it("starts republished posts only when today's new ones are made, or in the evening", async () => {
    await add(false);
    const other = (await postBySlug(db, EARBUDS)).id;
    await db.update(schema.posts).set({ status: "published", publishedAt: at("10:00") }).where(eq(schema.posts.id, other));
    await addVideoTasks(db, { posts: [{ postId: other, fresh: true }], now: at("10:00") });
    await run(at("10:00"));
    expect(enqueueVideo.mock.calls).toEqual([["generate-video-script", { postId: other, daily: true }]]);
    enqueueVideo.mockClear();
    await run(at("19:00"));
    expect(enqueueVideo.mock.calls.map((c) => c[1])).toEqual([{ postId: other, backup: true }, { postId: fryer, backup: true }]);
  });

  it("near a daily cap waits until the evening, then goes on", async () => {
    await add();
    await db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "github-actions", endpoint: "render", calledAt: at("09:00"), status: "sent" })));
    expect(await run(at("18:30"))).toBe(0);
    expect(await run(at("19:00"))).toBe(1);
  });

  const qa = (verdict: "pass" | "fail") => ({ autoRetries: 0, report: { checkedAt: "x", verdict, technicalFailure: false, transcript: null, items: [{ key: "voice", label: "음성 내용", status: "pass", detail: "", scenes: [6] }] } });

  it("asks for a lost QA, uploads what was never tried, closes, and reports once a night", async () => {
    await add();
    await script();
    await setVideo({ status: "in_review", videoUrl: "videos/AAA/video.mp4", renderedAt: at("10:20") });
    await run(at("10:25"));
    expect(enqueueVideo).not.toHaveBeenCalled();
    await run(at("10:30"));
    const { id, code } = await video();
    expect(enqueueVideo).toHaveBeenLastCalledWith("qa-video", { videoId: id });
    await setVideo({ qaJson: qa("pass") });
    await setAutomation(db, { youtubeAutoUpload: true });
    await db.insert(schema.socialAccounts).values({ platform: "youtube", accountName: "c", externalId: "c", tokenEnc: "x" });
    await run(at("11:00"));
    expect(enqueueVideo).toHaveBeenLastCalledWith("upload-youtube", { socialPostId: expect.any(Number) });
    await db.update(schema.socialPosts).set({ status: "published" }).where(eq(schema.socialPosts.videoId, id));
    enqueueVideo.mockClear();
    await run(at("11:30"));
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect((await task()).doneAt).not.toBeNull();
    expect(notify).not.toHaveBeenCalled();
    await run(at("22:30"));
    await run(at("23:00"));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe("오늘의 영상: 1편 중 1편 완성");
    expect(notify.mock.calls[0]![1]).toMatch(new RegExp(`✅ ${id}번 .+\\(${code}\\): 유튜브 올림, 상품 이름이 잘 안 들림`));
  });

  it("names a video by its number, title and code, and a post without one by its title", async () => {
    expect(await videoLabel(db, { postId: fryer })).toMatch(/^".+" 글$/);
    await add();
    await script();
    const { id, code } = await video();
    for (const by of [{ postId: fryer }, { videoId: id }]) expect(await videoLabel(db, by)).toMatch(new RegExp(`^영상 ${id}번 .+\\(${code}\\)$`));
    const [upload] = await db.insert(schema.socialPosts).values({ videoId: id, platform: "youtube", caption: "c", visibility: "public" }).returning({ id: schema.socialPosts.id });
    expect(await videoLabel(db, { socialPostId: upload!.id })).toContain(`영상 ${id}번`);
    expect(await videoLabel(db, { videoId: 9999 })).toBe("영상 9999번");
  });

  it("does not upload a video that failed QA, and says so in the report", async () => {
    await add();
    await script();
    await setVideo({ status: "in_review", videoUrl: "v.mp4", renderedAt: at("10:20"), qaJson: qa("fail") });
    await setAutomation(db, { youtubeAutoUpload: true });
    await run(at("22:30"));
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(notify.mock.calls[0]![1]).toContain("통과하지 못해");
  });

  it("carries an unfinished video over for two days and then gives it up; a post taken down is dropped", async () => {
    await add();
    await run(at("10:00", "2026-11-29"));
    expect(enqueueVideo).toHaveBeenCalledWith("generate-video-script", { postId: fryer, backup: true });
    await run(at("10:00", "2026-11-30"));
    expect((await task()).error).toContain("사흘");
    await add();
    await db.update(schema.posts).set({ status: "unpublished" }).where(eq(schema.posts.id, fryer));
    await run(at("10:30"));
    expect((await task()).doneAt).not.toBeNull();
  });

  it("in the evening uploads too go out on what is left of the caps", async () => {
    await add();
    await script();
    await setVideo({ status: "in_review", videoUrl: "v.mp4", renderedAt: at("10:20"), qaJson: qa("pass") });
    await setAutomation(db, { youtubeAutoUpload: true });
    await db.insert(schema.socialAccounts).values({ platform: "youtube", accountName: "c", externalId: "c", tokenEnc: "x" });
    await db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "github-actions", endpoint: "render", calledAt: at("09:00"), status: "sent" })));
    await run(at("18:30"));
    expect(enqueueVideo).not.toHaveBeenCalled();
    // The queue is down: nothing is left behind that looks like an upload on its way.
    enqueueVideo.mockRejectedValueOnce(new Error("redis"));
    await run(at("19:00"));
    expect(await db.select().from(schema.socialPosts)).toHaveLength(0);
    await run(at("19:30"));
    expect(enqueueVideo).toHaveBeenLastCalledWith("upload-youtube", { socialPostId: expect.any(Number) });
  });

  it("a post back in review goes on when it is published again", async () => {
    await add();
    await script();
    await db.update(schema.posts).set({ status: "needs_update" }).where(eq(schema.posts.id, fryer));
    await run(at("10:30"));
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect((await task()).doneAt).toBeNull();
    await db.update(schema.posts).set({ status: "published" }).where(eq(schema.posts.id, fryer));
    await run(at("11:00"));
    expect(enqueueVideo).toHaveBeenCalledWith("generate-video-voice", expect.anything());
  });

  it("does not take the old report for the last word while the automatic re-render waits", async () => {
    await add();
    await script();
    const broken = qa("fail");
    await setVideo({ status: "in_review", videoUrl: "v.mp4", renderedAt: at("10:20"), error: `${RENDER_WAITING} (한도)`, qaJson: { ...broken, autoRetries: 1, report: { ...broken.report, technicalFailure: true } } });
    await run(at("12:00"));
    expect((await task()).doneAt).toBeNull();
    await run(at("21:00"));
    expect(enqueueVideo).toHaveBeenCalledWith("render-video", { videoId: (await video()).id, settle: true });
  });

  describe("finished videos that wait their turn", () => {
    const wait = async () => {
      await script();
      await setVideo({ status: "in_review", videoUrl: "v.mp4", renderedAt: at("10:20"), qaJson: qa("pass") });
      await setAutomation(db, { youtubeAutoUpload: true });
      await db.insert(schema.socialAccounts).values({ platform: "youtube", accountName: "c", externalId: "c", tokenEnc: "x" });
      await holdVideos(db, { videoIds: [(await video()).id], now: at("09:00") });
    };
    /** `uploaded` other videos went public on the given day. */
    const wentPublic = async (uploaded: number, publishedAt: Date) => {
      const [base] = (await db.select().from(schema.posts).where(eq(schema.posts.id, fryer))) as [typeof schema.posts.$inferSelect];
      for (let i = 0; i < uploaded; i++) await db.insert(schema.posts).values({ ...base, id: undefined, slug: `other-guide-${i}`, topicId: null }).onConflictDoNothing();
      const others = (await db.select({ id: schema.posts.id, slug: schema.posts.slug }).from(schema.posts)).filter((p) => p.slug.startsWith("other-guide-")).slice(0, uploaded);
      for (const [i, { id: postId }] of others.entries()) {
        const code = `Q${i}Q`;
        await db.insert(schema.videos).values({ postId, code, status: "distributed" }).onConflictDoNothing();
        const [other] = await db.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.postId, postId));
        await db.insert(schema.socialPosts).values({ videoId: other!.id, platform: "youtube", caption: "c", visibility: "public", status: "published", publishedAt });
      }
    };
    const today = async (done: boolean, uploaded = 3) => {
      await wentPublic(uploaded, at("10:40"));
      const other = (await postBySlug(db, EARBUDS)).id;
      await db.update(schema.posts).set({ status: "published", publishedAt: at("10:00") }).where(eq(schema.posts.id, other));
      await addVideoTasks(db, { posts: [{ postId: other, fresh: true }], now: at("10:00") });
      if (done) await db.update(schema.videoTasks).set({ doneAt: at("11:00") }).where(eq(schema.videoTasks.postId, other));
    };
    const uploads = () => enqueueVideo.mock.calls.filter((c) => c[0] === "upload-youtube").length;

    it("goes up once the day's own videos are done", async () => {
      await wait();
      await today(true);
      await run(at("11:30"));
      expect(uploads()).toBe(1);
      expect((await task()).held).toBe(false);
    });

    it("waits while one of the day's own is unfinished, even at night", async () => {
      await wait();
      await today(false);
      for (const t of ["11:30", "19:00", "23:30"]) await run(at(t));
      expect(uploads()).toBe(0);
    });

    it("keeps its turn while the queue is busy or no channel is connected, and leaves the line when uploaded by hand", async () => {
      await wait();
      await today(true);
      await run(at("23:30"), true);
      expect((await task()).held).toBe(true);
      await db.delete(schema.socialAccounts);
      await run(at("11:30"));
      expect((await task()).held).toBe(true);
      await db.insert(schema.socialAccounts).values({ platform: "youtube", accountName: "c", externalId: "c", tokenEnc: "x" });
      await db.insert(schema.socialPosts).values({ videoId: (await video()).id, platform: "youtube", caption: "c", visibility: "public", status: "published" });
      await run(at("12:00"));
      expect(await task()).toMatchObject({ held: false, doneAt: at("12:00") });
      expect(uploads()).toBe(0);
      expect(await db.select().from(schema.apiUsage).where(eq(schema.apiUsage.endpoint, "held-video"))).toHaveLength(0);
    });

    it("waits on a day without three public videos, whatever the hour", async () => {
      await wait();
      await wentPublic(3, at("10:40", "2026-11-26"));
      for (const t of ["11:30", "19:00", "23:30"]) await run(at(t));
      await today(true, 2);
      for (const t of ["11:30", "19:00", "23:30"]) await run(at(t));
      expect(uploads()).toBe(0);
      expect((await task()).held).toBe(true);
    });

    it("does not go up before the day's posts are published, even if yesterday's videos went public after midnight", async () => {
      await wait();
      await wentPublic(3, at("00:40"));
      for (const t of ["01:30", "09:30"]) await run(at(t));
      await today(false, 0);
      await run(at("10:00"));
      expect(uploads()).toBe(0);
    });

    it("only one goes up a day", async () => {
      await wait();
      await today(true);
      await run(at("19:00"));
      expect(uploads()).toBe(1);
      const { id } = await video();
      await holdVideos(db, { videoIds: [id], now: at("19:05") });
      await db.delete(schema.socialPosts).where(eq(schema.socialPosts.videoId, id));
      await run(at("19:30"));
      expect(uploads()).toBe(1);
      await wentPublic(3, at("10:40", "2026-11-28"));
      await run(at("19:30", "2026-11-28"));
      expect(uploads()).toBe(2);
    });
  });

  describe("no script or photo problem stops a video", () => {
    const refusing = (): LlmClient => ({ model: "refused", complete: vi.fn(async () => ({})) });
    const down = (): LlmClient => ({ model: "down", complete: vi.fn(async () => Promise.reject(new Error("LLM down"))) });
    const noPhotos = async () => new Response("", { status: 404 });

    it("a refused script is tried with the next product, then again later, then the ready-made one is used", async () => {
      await add();
      const llm = refusing();
      for (let i = 0; i < 4; i++) await expect(script({ llm })).rejects.toThrow(VideoScriptError);
      expect(llm.complete).toHaveBeenCalledTimes(4 * 6);
      await run(at("12:00"));
      expect(enqueueVideo).toHaveBeenCalledWith("generate-video-script", { postId: fryer, backup: true });
      await runVideoJob({ name: "generate-video-script", payload: { postId: fryer, backup: true, trigger: "manual" }, attempt: 1 }, { ...makeDeps(db, { now: at("12:01") }), llm, fetch: photos });
      expect(llm.complete).toHaveBeenCalledTimes(4 * 6);
      expect(await video()).toMatchObject({ llmModel: AD_BACKUP_MODEL, style: "ad_a", status: "script", hookType: "assembled" });
    });

    it("waits for Claude during the day, and made by hand falls back at once", async () => {
      await add();
      await expect(script({ llm: down() })).rejects.toThrow("LLM down");
      expect((await task()).rejects).toBe(0);
      await runGenerateVideoScript({ db, llm: down(), now: () => at("10:01"), fetch: photos }, { postId: fryer });
      expect((await video()).llmModel).toBe(AD_BACKUP_MODEL);
    });

    it("looks unreadable photos up again twice, then shows the product's name", async () => {
      await add();
      const refreshPhotos = vi.fn(async () => {});
      for (let i = 0; i < 2; i++) await expect(script({ fetch: noPhotos, refreshPhotos })).rejects.toThrow("상품 사진");
      expect(refreshPhotos).toHaveBeenCalledTimes(2);
      const [blinded, first] = await productIdsOfPost(db, fryer);
      await db.update(schema.products).set({ videoImageOptOut: true }).where(eq(schema.products.id, blinded!));
      await script({ fetch: noPhotos, refreshPhotos });
      expect(VideoScriptSchema.parse((await video()).scriptJson).scenes.find((s) => s.kind === "product")!.productId).toBe(first);
      expect((await task()).note).toContain("사진 없이");
    });

    it("the look-up changes the photo only, never the price or a blinded product", async () => {
      const [a, b] = await productIdsOfPost(db, fryer);
      const product = async (id: number) => (await db.select().from(schema.products).where(eq(schema.products.id, id)))[0]!;
      await db.update(schema.products).set({ videoImageOptOut: true }).where(eq(schema.products.id, b!));
      const before = await product(a!);
      const search = vi.fn(async () => ({ productData: [{ productId: before.coupangProductId, productPrice: 1, productImage: "https://ads-partners.coupang.com/new.jpg" }] }));
      const count = (await productIdsOfPost(db, fryer)).length;
      expect(await refreshProductPhotos({ db, coupang: { search } as never }, fryer)).toEqual({ checked: count - 1, photos: 1 });
      expect(await product(a!)).toEqual({ ...before, imageUrl: "https://ads-partners.coupang.com/new.jpg" });
    });
  });
});
