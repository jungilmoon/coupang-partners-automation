// Step 11-3b: render-video job (PGlite + seed, memory storage, fake images and dispatcher).
import { RenderManifestSchema, assembleVideoScript, loadVideoScriptInput, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { GithubDispatchError, createMemoryStorage, silence, type BackdropImages, type RenderDispatcher, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { describeRenderError, runRenderVideo } from "./video-render";
import { runGenerateVideoVoice } from "./video-voice";

const tts: Tts = { voice: "ko-KR-Chirp3-HD-Orus", sampleRate: 24_000, synthesize: async () => silence(2000, 24_000) };
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function fakeImages(fail = false): BackdropImages & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    async generate(p) {
      if (fail) throw Object.assign(new Error("limit"), { name: "DailyLimitError" });
      prompts.push(p);
      return JPEG;
    },
  };
}
function fakeDispatcher(error?: Error): RenderDispatcher & { calls: { code: string; render_id: string }[] } {
  const calls: { code: string; render_id: string }[] = [];
  return {
    calls,
    async dispatch(inputs) {
      if (error) throw error;
      calls.push(inputs);
    },
  };
}

describe("runRenderVideo", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let sceneCount: number;

  beforeEach(async () => {
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    const script = assembleVideoScript((await loadVideoScriptInput(db, postId))!);
    sceneCount = script.scenes.length;
    ({ videoId, code } = await saveVideoScript(db, { postId, script, model: "guide-assembly", now: NOW }));
    await runGenerateVideoVoice({ db, tts, storage: createMemoryStorage(), now: () => NOW }, { videoId });
  });
  const row = async () => (await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!;

  it("uploads backgrounds and the manifest, marks the video rendering and starts the workflow", async () => {
    const storage = createMemoryStorage();
    const images = fakeImages();
    const dispatcher = fakeDispatcher();
    const detail = await runRenderVideo({ db, now: () => NOW, storage, images, dispatcher, newId: () => "run-1" }, { videoId });

    expect(dispatcher.calls).toEqual([{ code, render_id: "run-1" }]);
    expect(await row()).toMatchObject({ status: "rendering", renderId: "run-1", error: null });
    const manifest = RenderManifestSchema.parse(JSON.parse(storage.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
    expect(manifest).toMatchObject({ renderId: "run-1", code, voiceKey: `videos/${code}/voice.wav` });
    expect(manifest.props.scenes).toHaveLength(sceneCount);
    expect(manifest.backdropKeys).toEqual(Array.from({ length: sceneCount }, (_, i) => `videos/${code}/backdrop-${i}.jpg`));
    for (const k of manifest.backdropKeys) expect(storage.objects.get(k!)?.contentType).toBe("image/jpeg");
    // Only the fixed space prompts reach the image model.
    expect(images.prompts.every((p) => manifest.props.scenes.some((s) => s.backdrop === p))).toBe(true);
    expect(detail).toEqual({ videoId, scenes: sceneCount, backdrops: sceneCount, backdropFailed: 0 });
  });

  it("renders without backgrounds when there is no AI token or the AI call fails", async () => {
    for (const images of [null, fakeImages(true)]) {
      await db.update(schema.videos).set({ status: "script", renderId: null }).where(eq(schema.videos.id, videoId));
      const storage = createMemoryStorage();
      const detail = await runRenderVideo({ db, now: () => NOW, storage, images, dispatcher: fakeDispatcher(), newId: () => "r" }, { videoId });
      const manifest = RenderManifestSchema.parse(JSON.parse(storage.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
      expect(manifest.backdropKeys.every((k) => k === null)).toBe(true);
      expect(detail).toMatchObject({ backdrops: 0 });
    }
  });

  it("a failed dispatch puts the video back with a Korean reason", async () => {
    const dispatcher = fakeDispatcher(new GithubDispatchError(401, "GitHub workflow dispatch failed: HTTP 401"));
    await expect(
      runRenderVideo({ db, now: () => NOW, storage: createMemoryStorage(), images: null, dispatcher, newId: () => "r" }, { videoId }),
    ).rejects.toThrow();
    const r = await row();
    expect(r).toMatchObject({ status: "script", renderId: null });
    expect(r.error).toMatch(/GitHub 토큰/);
  });

  it("refuses a video without narration and does not dispatch", async () => {
    await db.update(schema.videos).set({ voiceJson: null, voiceUrl: null }).where(eq(schema.videos.id, videoId));
    const dispatcher = fakeDispatcher();
    await expect(
      runRenderVideo({ db, now: () => NOW, storage: createMemoryStorage(), images: null, dispatcher, newId: () => "r" }, { videoId }),
    ).rejects.toThrow(/음성/);
    expect(dispatcher.calls).toEqual([]);
  });

  it("passes the Coupang images of products that are not blinded (step 11-3d)", async () => {
    const [first] = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, (await row()).postId)).orderBy(schema.postProducts.rank);
    const url = "https://ads-partners.coupang.com/image1/a.jpg";
    await db.update(schema.products).set({ imageUrl: url }).where(eq(schema.products.id, first!.productId));
    const storage = createMemoryStorage();
    await runRenderVideo({ db, now: () => NOW, storage, images: null, dispatcher: fakeDispatcher(), newId: () => "r" }, { videoId });
    const manifest = RenderManifestSchema.parse(JSON.parse(storage.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
    expect(manifest.props.scenes.filter((s) => s.productImage === url)).toHaveLength(1);
  });

  it("explains GitHub errors in Korean", () => {
    expect(describeRenderError(new GithubDispatchError(403, "x"))).toMatch(/GitHub 토큰/);
    expect(describeRenderError(new GithubDispatchError(404, "x"))).toMatch(/render\.yml/);
    expect(describeRenderError(new Error("R2 upload failed: HTTP 500"))).toMatch(/R2/);
  });
});
