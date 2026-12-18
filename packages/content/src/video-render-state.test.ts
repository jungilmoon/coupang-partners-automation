// Step 11-3b: the render hand-off between the worker, GitHub Actions and the site callback.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import {
  RENDER_STALE_MS,
  RenderCallbackSchema,
  completeVideoRender,
  getVideoForQa,
  getVideoForRender,
  recentVideoNarrations,
  renderBlockReason,
  saveQaReport,
  setProductVideoImageOptOut,
  revertVideoRender,
  signRenderCallback,
  startVideoRender,
  verifyRenderCallback,
  videoRenderKeys,
} from "./video-render-state";
import { getPublicVideo, saveVideoScript, saveVideoVoice, type VideoScript, type VideoVoice } from "./videos";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));
const NOW = new Date("2026-12-18T01:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const script = (productIds: number[]): VideoScript => ({
  hook: "에어프라이어 고르기 전에",
  scenes: [
    { kind: "intro", narration: "처음 사는 분을 위해 정리했어요.", caption: "고르기 전에" },
    ...productIds.map((productId) => ({ kind: "product" as const, productId, narration: "손질이 쉬워요.", caption: "손질 쉬움" })),
    { kind: "summary", narration: "쓰임새부터 정하세요.", caption: "쓰임새부터" },
  ],
});
const voice = (n: number): VideoVoice => ({
  voice: "ko-KR-Chirp3-HD-Orus",
  sampleRate: 24000,
  totalMs: n * 3300 - 300,
  scenes: Array.from({ length: n }, (_, index) => ({ index, startMs: index * 3300, durationMs: 3000 })),
});

describe("render keys and callback signing", () => {
  it("keeps every file of a video under videos/{code}/", () => {
    const k = videoRenderKeys("K7P");
    expect(k).toMatchObject({
      manifest: "videos/K7P/render.json",
      voice: "videos/K7P/voice.wav",
      video: "videos/K7P/video.mp4",
      cover: "videos/K7P/cover.jpg",
      og: "videos/K7P/og.jpg",
    });
    expect(k.backdrop(2)).toBe("videos/K7P/backdrop-2.jpg");
  });

  it("signs the raw body with HMAC-SHA256 and rejects any change", () => {
    const body = JSON.stringify({ code: "K7P", renderId: "r1", ok: true });
    const sig = signRenderCallback("secret", body);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyRenderCallback("secret", body, sig)).toBe(true);
    expect(verifyRenderCallback("secret", body.replace("true", "false"), sig)).toBe(false);
    expect(verifyRenderCallback("other", body, sig)).toBe(false);
    expect(verifyRenderCallback("secret", body, "")).toBe(false);
    expect(verifyRenderCallback("", body, signRenderCallback("", body))).toBe(false);
  });

  it("accepts only the known callback fields and a short error", () => {
    expect(RenderCallbackSchema.parse({ code: "K7P", renderId: "r1", ok: true, durationSec: 41 })).toMatchObject({ ok: true });
    expect(RenderCallbackSchema.safeParse({ code: "K7P", renderId: "r1", ok: true, videoUrl: "https://x" }).success).toBe(false);
    expect(RenderCallbackSchema.safeParse({ code: "K7P", renderId: "r1", ok: false, error: "x".repeat(2000) }).success).toBe(false);
  });
});

describe("render state", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let sceneCount: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seed(db, { now: NOW });
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const productIds = (await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, post!.id))).map((r) => r.productId);
    sceneCount = productIds.length + 2;
    ({ videoId, code } = await saveVideoScript(db, { postId: post!.id, script: script(productIds), model: "guide-assembly", now: NOW }));
  });

  const addVoice = () => saveVideoVoice(db, { videoId, key: `videos/${code}/voice.wav`, voice: voice(sceneCount), now: NOW });
  const row = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!;

  it("needs narration before rendering", async () => {
    const v = await getVideoForRender(db, videoId);
    expect(renderBlockReason(v!, NOW)).toMatch(/음성/);
    await expect(startVideoRender(db, { videoId, renderId: "r1", now: NOW })).rejects.toThrow(/음성/);
  });

  it("returns what the worker needs: script, voice, post title", async () => {
    await addVoice();
    const v = await getVideoForRender(db, videoId);
    expect(v).toMatchObject({ id: videoId, code, status: "script", voiceKey: `videos/${code}/voice.wav`, videoKey: null });
    expect(v!.script?.scenes).toHaveLength(sceneCount);
    expect(v!.voice?.scenes).toHaveLength(sceneCount);
    expect(v!.postTitle).toBeTruthy();
    expect(renderBlockReason(v!, NOW)).toBeNull();
    expect(await getVideoForRender(db, 999_999)).toBeNull();
  });

  it("starts once, blocks a second start until the run is stale, then allows a restart", async () => {
    await addVoice();
    expect(await startVideoRender(db, { videoId, renderId: "r1", now: NOW })).toEqual({ previousStatus: "script" });
    expect(await row()).toMatchObject({ status: "rendering", renderId: "r1", error: null });
    await expect(startVideoRender(db, { videoId, renderId: "r2", now: later(60_000) })).rejects.toThrow(/렌더링 중/);
    const stale = later(RENDER_STALE_MS + 1);
    expect(await startVideoRender(db, { videoId, renderId: "r2", now: stale })).toEqual({ previousStatus: "script" });
    expect((await row()).renderId).toBe("r2");
  });

  it("a successful callback stores the MP4 key and moves the video to review", async () => {
    await addVoice();
    await startVideoRender(db, { videoId, renderId: "r1", now: NOW });
    const res = await completeVideoRender(db, { payload: { code, renderId: "r1", ok: true, durationSec: 16 }, now: later(300_000) });
    expect(res).toEqual({ applied: true, videoId, status: "in_review" });
    expect(await row()).toMatchObject({
      status: "in_review",
      videoUrl: `videos/${code}/video.mp4`,
      renderedAt: later(300_000),
      renderId: null,
      error: null,
      durationSec: 16,
    });
    expect((await getPublicVideo(db, code))?.rendered).toBe(true);
  });

  it("ignores a callback for another run, an unknown code or a video that is not rendering", async () => {
    await addVoice();
    expect((await completeVideoRender(db, { payload: { code, renderId: "r1", ok: true }, now: NOW })).applied).toBe(false);
    await startVideoRender(db, { videoId, renderId: "r2", now: NOW });
    expect((await completeVideoRender(db, { payload: { code, renderId: "r1", ok: true }, now: NOW })).applied).toBe(false);
    expect((await completeVideoRender(db, { payload: { code: "ZZZ", renderId: "r2", ok: true }, now: NOW })).applied).toBe(false);
    expect((await row()).status).toBe("rendering");
  });

  it("a failed callback goes back to the script stage with the reason; a re-render failure keeps the old MP4", async () => {
    await addVoice();
    await startVideoRender(db, { videoId, renderId: "r1", now: NOW });
    expect(await completeVideoRender(db, { payload: { code, renderId: "r1", ok: false, error: "chrome crashed" }, now: NOW })).toEqual({
      applied: true,
      videoId,
      status: "script",
    });
    expect(await row()).toMatchObject({ status: "script", renderId: null, videoUrl: null });
    expect((await row()).error).toMatch(/렌더링에 실패.*chrome crashed/);

    await startVideoRender(db, { videoId, renderId: "r2", now: NOW });
    await completeVideoRender(db, { payload: { code, renderId: "r2", ok: true }, now: NOW });
    expect(await startVideoRender(db, { videoId, renderId: "r3", now: NOW })).toEqual({ previousStatus: "in_review" });
    await completeVideoRender(db, { payload: { code, renderId: "r3", ok: false, error: "x" }, now: NOW });
    expect(await row()).toMatchObject({ status: "in_review", videoUrl: `videos/${code}/video.mp4` });
  });

  it("a failed dispatch restores the previous status and records the reason", async () => {
    await addVoice();
    await startVideoRender(db, { videoId, renderId: "r1", now: NOW });
    await revertVideoRender(db, { videoId, renderId: "r1", previousStatus: "script", error: "GitHub 실행 실패", now: NOW });
    expect(await row()).toMatchObject({ status: "script", renderId: null, error: "GitHub 실행 실패" });
  });

  it("a new script cannot replace a video in review or rendering", async () => {
    await addVoice();
    await startVideoRender(db, { videoId, renderId: "r1", now: NOW });
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    await expect(saveVideoScript(db, { postId: post!.id, script: script([]), model: "x", now: NOW })).rejects.toThrow();
  });

  it("hands the renderer each product's Coupang image unless the product is opted out", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const ids = (await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, post!.id))).map((r) => r.productId);
    await db.update(schema.products).set({ imageUrl: "https://ads-partners.coupang.com/image1/a.jpg" }).where(eq(schema.products.id, ids[0]!));
    await db.update(schema.products).set({ imageUrl: "https://example.com/not-coupang.jpg" }).where(eq(schema.products.id, ids[1]!));
    await db.update(schema.products).set({ imageUrl: null }).where(eq(schema.products.id, ids[2]!));
    let v = await getVideoForRender(db, videoId);
    expect(v!.productImages[ids[0]!]).toBe("https://ads-partners.coupang.com/image1/a.jpg");
    expect(v!.productImages[ids[1]!]).toBeUndefined();
    expect(v!.productImages[ids[2]!]).toBeUndefined();

    expect(await setProductVideoImageOptOut(db, { productId: ids[0]!, optOut: true })).toBe(true);
    v = await getVideoForRender(db, videoId);
    expect(v!.productImages[ids[0]!]).toBeUndefined();
    expect(await setProductVideoImageOptOut(db, { productId: 999_999, optOut: true })).toBe(false);
  });

  it("stores the QA measurements from the callback and keeps the automatic re-render count (step 12)", async () => {
    await addVoice();
    const measurements = {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 16,
      hasAudio: true,
      meanDb: -20,
      silences: [],
      blackRanges: [],
      frozenRanges: [],
    };
    await startVideoRender(db, { videoId, renderId: "r1", now: NOW });
    await completeVideoRender(db, { payload: { code, renderId: "r1", ok: true, durationSec: 16, measurements }, now: NOW });
    let qa = (await getVideoForQa(db, videoId))!;
    expect(qa.qa).toEqual({ measurements, autoRetries: 0 });
    expect(qa.script?.scenes).toHaveLength(sceneCount);
    expect(qa.voiceKey).toBe(`videos/${code}/voice.wav`);
    expect(qa.allowedNumbersText).toContain(qa.postTitle);

    const report = {
      checkedAt: NOW.toISOString(),
      verdict: "fail" as const,
      technicalFailure: true,
      items: [],
      transcript: null,
    };
    await saveQaReport(db, { videoId, report, autoRetries: 1 });
    qa = (await getVideoForQa(db, videoId))!;
    expect(qa.qa).toEqual({ measurements, report, autoRetries: 1 });

    // A re-render replaces the measurements and the report but keeps the retry count.
    await startVideoRender(db, { videoId, renderId: "r2", now: NOW });
    await completeVideoRender(db, { payload: { code, renderId: "r2", ok: true, measurements: { ...measurements, meanDb: -18 } }, now: NOW });
    qa = (await getVideoForQa(db, videoId))!;
    expect(qa.qa).toEqual({ measurements: { ...measurements, meanDb: -18 }, autoRetries: 1 });
  });

  it("lists other videos' narration from the last 30 days for the duplicate check", async () => {
    expect(await recentVideoNarrations(db, { excludeVideoId: videoId, now: NOW })).toEqual([]);
    const [other] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "winter-camping-guide"));
    const { code: otherCode } = await saveVideoScript(db, { postId: other!.id, script: script([1, 2, 3]), model: "x", now: NOW });
    const list = await recentVideoNarrations(db, { excludeVideoId: videoId, now: NOW });
    expect(list).toEqual([{ code: otherCode, text: "처음 사는 분을 위해 정리했어요. 손질이 쉬워요. 손질이 쉬워요. 손질이 쉬워요. 쓰임새부터 정하세요." }]);
    expect(await recentVideoNarrations(db, { excludeVideoId: videoId, now: later(31 * 86_400_000) })).toEqual([]);
  });
});
