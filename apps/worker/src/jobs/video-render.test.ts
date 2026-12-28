// Step 11-3b: render-video job (PGlite + seed, memory storage, fake images and dispatcher).
import { RenderManifestSchema, assembleVideoScript, loadVideoScriptInput, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { GithubDispatchError, createMemoryStorage, silence, type BackdropImages, type RenderDispatcher, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, withProductPhotos, type TestDb } from "../test-helpers";
import { describeRenderError, runRenderVideo } from "./video-render";
import { createMockLlm } from "../llm";
import { runGenerateVideoScript } from "./video-script";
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

  describe("ad styles", () => {
    const PNG = Buffer.from("frame");
    const adImages = (failFirst = false) => {
      const calls: string[] = [];
      return { calls, generate: async (p: string) => { calls.push(p); if (failFirst) throw Object.assign(new Error("limit"), { name: "DailyLimitError" }); return PNG; } };
    };
    const manifestOf = (s: ReturnType<typeof createMemoryStorage>) => RenderManifestSchema.parse(JSON.parse(s.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
    const again = () => db.update(schema.videos).set({ status: "script", renderId: null }).where(eq(schema.videos.id, videoId));
    let storage: ReturnType<typeof createMemoryStorage>;
    const notes: string[] = [];
    const base = () => ({ db, now: () => NOW, storage, images: fakeImages(), dispatcher: fakeDispatcher(), newId: () => "r", presign: (k: string) => `https://r2.test/${k}`, notify: async (t: string) => void notes.push(t) });

    beforeEach(async () => {
      storage = createMemoryStorage();
      notes.length = 0;
      const postId = (await row()).postId;
      await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: await withProductPhotos(db, postId) }, { postId, style: "ad_b" });
      await runGenerateVideoVoice({ db, tts, storage: createMemoryStorage(), now: () => NOW }, { videoId });
    });

    it("plan B: draws the person, makes one clip, and pays only once across re-renders", async () => {
      const images = adImages();
      const clips = { n: 0, generate: async ({ imageUrl }: { imageUrl: string }) => { clips.n++; expect(imageUrl).toBe(`https://r2.test/videos/${code}/ad-pick.jpg`); return Buffer.from("mp4"); } };
      const deps = base();
      expect(await runRenderVideo({ ...deps, adImages: images, clips }, { videoId })).toMatchObject({ adFrames: 8, adClip: 1, backdrops: 0 });
      const m = manifestOf(storage);
      expect(m.ad).toMatchObject({ clip: true });
      expect(m.props.ad?.clipScene).toBe(4);
      expect(deps.images.prompts).toEqual([]);
      for (const id of m.ad!.frames) expect(storage.objects.has(`videos/${code}/ad-${id}.jpg`)).toBe(true);
      await again();
      await runRenderVideo({ ...deps, adImages: images, clips }, { videoId });
      expect([images.calls.length, clips.n]).toEqual([8, 1]);
      await again();
      await runRenderVideo({ ...deps, adImages: images, clips }, { videoId, freshImages: true });
      expect([images.calls.length, clips.n]).toEqual([16, 2]);
      expect(notes).toEqual([]);
    });

    it("plan B without keys or without balance becomes plan A, and says so", async () => {
      for (const clips of [null, { generate: async () => Promise.reject(Object.assign(new Error("x"), { name: "AdClipError", status: 402 })) }]) {
        await again();
        await runRenderVideo({ ...base(), adImages: adImages(), clips }, { videoId });
        expect(manifestOf(storage)).toMatchObject({ ad: { clip: false }, props: { ad: { clipScene: null } } });
      }
      expect(notes).toEqual(["B안 대신 A안으로 제작", "B안 대신 A안으로 제작"]);
    });

    it("plan B: a paid request that did not finish is resumed, never sent twice", async () => {
      const asked: (string | undefined)[] = [];
      let fail = true;
      const clips = {
        generate: async ({ requestId, onSubmitted }: { requestId?: string; onSubmitted?: (id: string) => Promise<void> }) => {
          asked.push(requestId);
          if (!requestId) await onSubmitted?.("r-1");
          if (fail) throw Object.assign(new Error("x"), { name: "AdClipError", status: 408 });
          return Buffer.from("mp4");
        },
      };
      await runRenderVideo({ ...base(), adImages: adImages(), clips }, { videoId });
      expect(manifestOf(storage).ad?.clip).toBe(false);
      fail = false;
      await again();
      await runRenderVideo({ ...base(), adImages: adImages(), clips }, { videoId });
      expect(asked).toEqual([undefined, "r-1"]);
      expect(manifestOf(storage).ad?.clip).toBe(true);
    });

    it("plan B: with an unknown answer it does not pay again by itself; a refused one may retry", async () => {
      let n = 0;
      const failing = (extra: object) => ({ generate: async () => { n++; throw Object.assign(new Error("x"), { name: "AdClipError", status: 502, ...extra }); } });
      await runRenderVideo({ ...base(), adImages: adImages(), clips: failing({ status: 402, rejected: true }) }, { videoId });
      await again();
      await runRenderVideo({ ...base(), adImages: adImages(), clips: failing({}) }, { videoId });
      expect(n).toBe(2);
      await again();
      await runRenderVideo({ ...base(), adImages: adImages(), clips: failing({}) }, { videoId });
      expect(n).toBe(2);
      expect(notes).toHaveLength(3);
      await again();
      await runRenderVideo({ ...base(), adImages: adImages(), clips: failing({}) }, { videoId, freshImages: true });
      expect(n).toBe(3);
    });

    it("without pictures the video still renders in the classic look", async () => {
      await runRenderVideo({ ...base(), adImages: adImages(true) }, { videoId });
      const m = manifestOf(storage);
      expect(m.ad).toBeUndefined();
      expect(m.props.ad).toBeUndefined();
      expect(m.backdropKeys.every(Boolean)).toBe(true);
      expect(notes).toEqual(["AI 인물 이미지 실패"]);
    });
  });

  it("explains GitHub errors in Korean", () => {
    expect(describeRenderError(new GithubDispatchError(403, "x"))).toMatch(/GitHub 토큰/);
    expect(describeRenderError(new GithubDispatchError(404, "x"))).toMatch(/render\.yml/);
    expect(describeRenderError(new Error("R2 upload failed: HTTP 500"))).toMatch(/R2/);
  });
});
