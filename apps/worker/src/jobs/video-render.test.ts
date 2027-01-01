// Step 11-3b: render-video job (PGlite + seed, memory storage, fake images and dispatcher).
import { addLibraryClip, completeVideoRender, usableLibraryClips, RenderManifestSchema, assembleVideoScript, loadVideoScriptInput, saveVideoScript, setVideoStyle } from "@repo/content";
import { schema } from "@repo/db";
import { GithubDispatchError, createMemoryStorage, silence, type BackdropImages, type FootageLibrary, type RenderDispatcher, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, withProductPhotos, type TestDb } from "../test-helpers";
import { describeRenderError, runRenderVideo } from "./video-render";
import { runVideoJob } from "../runner";
import { createMockLlm } from "../llm";
import { runGenerateVideoScript } from "./video-script";
import { runGenerateVideoVoice } from "./video-voice";

const tts: Tts = { voice: "ko-KR-Chirp3-HD-Orus", sampleRate: 24_000, synthesize: async () => silence(2000, 24_000) };
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function fakeImages(fail = false): BackdropImages & { prompts: string[]; scenes: string[] } {
  const prompts: string[] = [];
  const scenes: string[] = [];
  return {
    prompts,
    scenes,
    async scene(p) {
      if (fail) throw Object.assign(new Error("limit"), { name: "DailyLimitError" });
      scenes.push(p);
      return JPEG;
    },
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
    /** Finds a table for every scene; `only` = how many clips exist in all. */
    const library = (only = 99) => {
      const asked: string[] = [];
      return {
        asked,
        picture: async () => JPEG,
        search: async (q: string) => {
          asked.push(q);
          return Array.from({ length: only }, (_, i) => ({ id: String(i + 1), page: `https://coverr.co/videos/clean-table-${i + 1}`, title: "Clean table", about: "", durationSec: 3, link: `https://cdn.coverr.co/videos/t-${i + 1}/1080p.mp4`, picture: "https://cdn.coverr.co/videos/t/thumbnail" }));
        },
      };
    };
    const manifestOf = (s: ReturnType<typeof createMemoryStorage>) => RenderManifestSchema.parse(JSON.parse(s.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
    const again = () => db.update(schema.videos).set({ status: "script", renderId: null }).where(eq(schema.videos.id, videoId));
    let storage: ReturnType<typeof createMemoryStorage>;
    const notes: string[] = [];
    let photos: Awaited<ReturnType<typeof withProductPhotos>>;
    const base = () => ({ db, now: () => NOW, storage, images: fakeImages(), drawScenes: true, dispatcher: fakeDispatcher(), newId: () => "r", fetch: photos, footage: library() as FootageLibrary, vision: { describePicture: async () => "Empty. Logo: none. A clean wooden table.", readPhotoText: async () => "" }, notify: async (t: string) => void notes.push(t) });

    beforeEach(async () => {
      storage = createMemoryStorage();
      notes.length = 0;
      const postId = (await row()).postId;
      photos = await withProductPhotos(db, postId);
      await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId, style: "ad_b" });
      await runGenerateVideoVoice({ db, tts, storage: createMemoryStorage(), now: () => NOW }, { videoId });
    });

    it("plan A: finds footage once, keeps it across re-renders, and looks for other clips when asked", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const footage = library();
      const deps = { ...base(), footage };
      expect(await runRenderVideo(deps, { videoId })).toMatchObject({ footage: 6, pictures: 0, adClip: 0, backdrops: 0 });
      const first = manifestOf(storage).ad!.footage.map((f) => f!.id);
      expect(new Set(first).size).toBe(6);
      expect([deps.images.prompts, deps.images.scenes]).toEqual([[], []]);
      const searches = footage.asked.length;
      await again();
      await runRenderVideo(deps, { videoId });
      expect(footage.asked).toHaveLength(searches);
      await again();
      await runRenderVideo(deps, { videoId, freshImages: true });
      expect(manifestOf(storage).ad!.footage.some((f) => first.includes(f!.id))).toBe(false);
      expect(notes).toEqual([]);
    });

    it("a scene without a fitting clip is drawn, kept across re-renders, and works without the library too", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const deps = { ...base(), footage: library(2) };
      expect(await runRenderVideo(deps, { videoId })).toMatchObject({ footage: 2, pictures: 4 });
      expect(manifestOf(storage).ad!).toMatchObject({ pictures: [2, 3, 4, 5] });
      expect(manifestOf(storage).ad!.footage.map(Boolean)).toEqual([true, true, false, false, false, false]);
      expect(storage.objects.get(`videos/${code}/ad-scene-2.jpg`)?.contentType).toBe("image/jpeg");
      expect(deps.images.scenes.every((p) => /no hands/.test(p))).toBe(true);
      await again();
      await runRenderVideo(deps, { videoId });
      expect(deps.images.scenes).toHaveLength(4);
      await again();
      // No other clips to be had: the two it has stay, the rest is drawn anew.
      expect(await runRenderVideo({ ...base(), footage: null }, { videoId, freshImages: true })).toMatchObject({ footage: 2, pictures: 4 });
      expect(notes).toEqual([]);
    });

    it("a quota that ran out half way is told, and the next render fills in only the open scenes", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const images = fakeImages();
      let left = 3;
      const short = { ...images, scene: async (p: string) => { if (left-- <= 0) throw Object.assign(new Error("quota"), { name: "WorkersAiError", status: 429 }); return images.scene(p); } };
      expect(await runRenderVideo({ ...base(), footage: null, images: short }, { videoId })).toMatchObject({ pictures: 3 });
      expect(left).toBe(-1);
      expect(notes).toEqual(["일부 장면을 상품 화면으로 제작"]);
      await again();
      const later = fakeImages();
      expect(await runRenderVideo({ ...base(), footage: null, images: later }, { videoId })).toMatchObject({ pictures: 6 });
      expect(later.scenes).toHaveLength(3);
      expect(notes).toHaveLength(1);
    });

    it("our own library goes first, the rest shows the product unless drawing is on, and later clips fill the open scenes", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const add = (n: number) => addLibraryClip(db, { page: `https://www.pexels.com/video/wiping-${n}/`, title: "Wiping", shows: "나무 식탁을 닦는 손", tags: "wiping, wooden table", durationSec: 4, startSec: 1 }, async () => undefined);
      const ids = [await add(1), await add(2)];
      const deps = { ...base(), footage: null, vision: null, drawScenes: false };
      expect(await runRenderVideo(deps, { videoId })).toMatchObject({ footage: 2, pictures: 0 });
      expect(manifestOf(storage).ad!.footage.slice(0, 3)).toMatchObject([{ file: `library/${ids[0]}.mp4`, startSec: 1 }, { file: `library/${ids[1]}.mp4` }, null]);
      expect((await usableLibraryClips(db)).every((c) => c.lastUsedAt?.getTime() === NOW.getTime())).toBe(true);
      expect(notes).toEqual(["일부 장면을 상품 화면으로 제작"]);
      await again();
      await runRenderVideo(deps, { videoId });
      expect(notes).toHaveLength(1);
      await add(3);
      await again();
      expect(await runRenderVideo(deps, { videoId })).toMatchObject({ footage: 3 });
      expect(manifestOf(storage).ad!.footage[0]!.id).toBe(`L${ids[0]}`);
      // Nothing else to show: the clips stay instead of falling back to the classic look.
      await again();
      expect(await runRenderVideo(deps, { videoId, freshImages: true })).toMatchObject({ footage: 3 });
    });

    it("other pictures asked for and none found: the old one stays only where it still fits its line", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      expect(await runRenderVideo({ ...base(), footage: library(2), drawScenes: false }, { videoId })).toMatchObject({ footage: 2 });
      const asked: string[] = [];
      const choose = async (scenes: { candidates: { id: string; shows: string }[] }[]) => {
        asked.push(...scenes.flatMap((s) => s.candidates.map((c) => c.shows)));
        return scenes.map((_, i) => (i === 0 ? ["before-0"] : []));
      };
      await again();
      expect(await runRenderVideo({ ...base(), footage: null, drawScenes: false, choose }, { videoId, freshImages: true })).toMatchObject({ footage: 1 });
      expect(asked).toEqual(["Clean table", "Clean table"]);
      expect(manifestOf(storage).ad!.footage.map(Boolean)).toEqual([true, false, false, false, false, false]);
      // Dropped for good: not back when the model cannot be asked.
      await again();
      const silent = async () => Promise.reject(new Error("down"));
      expect(await runRenderVideo({ ...base(), footage: null, drawScenes: false, choose: silent }, { videoId, freshImages: true })).toMatchObject({ footage: 1 });
    });

    it("never falls back to the old look: scenes without footage show the product, and that is said", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      for (const over of [{ footage: library(0) }, { footage: null }, { vision: null }, { vision: { describePicture: async () => "A child at a table. Logo: none", readPhotoText: async () => "" } }]) {
        await again();
        const deps = { ...base(), ...over, drawScenes: false };
        expect(await runRenderVideo(deps, { videoId, freshImages: true })).toMatchObject({ footage: 0, backdrops: 0 });
        expect(manifestOf(storage).props.ad).toBeTruthy();
        expect(deps.images.prompts).toEqual([]);
      }
      expect(notes).toEqual(Array(4).fill("일부 장면을 상품 화면으로 제작"));
    });

    it("a real photo is kept with the video and marked as real", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const photo = (n: number) => ({ id: `i${n}`, page: `https://pixabay.com/photos/table-${n}/`, title: "Clean table", about: "", durationSec: 60, link: `https://pixabay.com/get/g${n}_1280.jpg`, picture: `https://pixabay.com/get/g${n}_640.jpg`, photo: true as const });
      const footage = { picture: async () => JPEG, search: async () => [1, 2, 3].map(photo) };
      const fetch = async (url: string) => (url.startsWith("https://pixabay.com/get/") ? new Response(new Uint8Array(JPEG)) : photos());
      const deps = { ...base(), footage, fetch, drawScenes: false };
      expect(await runRenderVideo(deps, { videoId })).toMatchObject({ footage: 0, pictures: 3, photos: 3 });
      expect(manifestOf(storage).ad).toMatchObject({ pictures: [0, 1, 2], photos: [0, 1, 2] });
      expect(storage.objects.has(`videos/${code}/ad-scene-0.jpg`)).toBe(true);
      await again();
      expect(await runRenderVideo({ ...deps, footage: null }, { videoId })).toMatchObject({ photos: 3 });
    });

    it("waits for a used-up free limit, keeps what it found, and makes the video by itself later", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      let left = 2;
      const quota = { describePicture: async () => { if (left-- <= 0) throw Object.assign(new Error("quota"), { name: "WorkersAiQaError", status: 429 }); return "Empty. Logo: none. A clean wooden table."; }, readPhotoText: async () => "" };
      const queued: unknown[] = [];
      const run = (payload: object, over: object = {}) =>
        runVideoJob({ name: "render-video", payload: { videoId, trigger: "manual", ...payload }, attempt: 1 }, { db, now: () => NOW, llm: createMockLlm(), notify: async (t: string) => void notes.push(t), enqueueVideo: async (...a: unknown[]) => void queued.push(a), render: () => ({ ...base(), drawScenes: false, ...over }) } as never);
      expect(await run({}, { vision: quota })).toEqual({ videoId, waiting: 1 });
      expect(queued).toEqual([["render-video", { videoId, waits: 1, waitId: expect.any(String) }, { delayMs: 3 * 3_600_000 }]]);
      const id = () => ({ waitId: ((queued.at(-1) as unknown[])[1] as { waitId: string }).waitId });
      expect(await run({ waits: 1, waitId: "older" }, { vision: quota })).toEqual({ videoId, skipped: 1 });
      expect(await row()).toMatchObject({ status: "script", error: expect.stringContaining("저절로 다시") });
      expect(await run({ waits: 1, ...id() }, { vision: quota })).toEqual({ videoId, waiting: 2 });
      // Near a daily cap the retry is put off, and that counts as a try.
      const usage = await db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "github-actions", endpoint: "render", calledAt: NOW, status: "sent" }))).returning({ id: schema.apiUsage.id });
      expect(await run({ waits: 2, ...id() })).toEqual({ videoId, waiting: 3 });
      for (const u of usage) await db.delete(schema.apiUsage).where(eq(schema.apiUsage.id, u.id));
      expect(await run({ waits: 2, ...id() })).toMatchObject({ footage: 6 });
      expect(notes.filter((n) => n === "영상 제작 대기")).toHaveLength(1);
      // The video is being made: a leftover try does nothing.
      expect(await run({ waits: 3, ...id() })).toEqual({ videoId, skipped: 1 });
      // The last try does not wait any longer.
      await db.update(schema.videos).set({ status: "script", renderId: null, adAssets: null, error: null }).where(eq(schema.videos.id, videoId));
      await run({}, { vision: quota });
      expect(await run({ waits: 12, ...id() }, { vision: quota })).toMatchObject({ footage: 0 });
    });

    it("waits once when a footage site is down, then makes the video with what there is", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const footage = { ...library(0), problems: () => [Object.assign(new Error("Pixabay photo search failed: HTTP 503"), { name: "FootageError", status: 503 })] };
      const deps = { ...base(), footage, drawScenes: false };
      await expect(runRenderVideo(deps, { videoId })).rejects.toMatchObject({ name: "FootageWaitError" });
      expect(await runRenderVideo(deps, { videoId, patient: false })).toMatchObject({ footage: 0 });
    });

    it("a refused key is named when nothing was found at all", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const details: string[] = [];
      const footage = { ...library(0), problems: () => [Object.assign(new Error("Pixabay search failed: HTTP 403"), { name: "FootageError", status: 403 })] };
      await runRenderVideo({ ...base(), footage, drawScenes: false, notify: async (_t: string, d: string) => void details.push(d) }, { videoId });
      expect(details).toHaveLength(1);
      expect(details[0]).toMatch(/키/);
    });

    it("the clips of the public MP4 stay on record until a new one is done", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      const shown = ["pixabay:1", "pixabay:2"];
      const adAssets = { planHash: "0".repeat(16), footage: Array(6).fill(null), clipScene: null, shown };
      await db.update(schema.videos).set({ adAssets, videoUrl: "videos/x/video.mp4" }).where(eq(schema.videos.id, videoId));
      await runRenderVideo(base(), { videoId });
      const kept = async () => ((await row()).adAssets as { shown?: string[] }).shown;
      expect(await kept()).toEqual(shown);
      const callback = { code, renderId: "r" };
      await completeVideoRender(db, { payload: { ...callback, ok: false, error: "x" }, now: NOW });
      expect(await kept()).toEqual(shown);
      await runRenderVideo({ ...base(), footage: library() }, { videoId, freshImages: true });
      expect(await kept()).toEqual(shown);
      await completeVideoRender(db, { payload: { ...callback, ok: true }, now: NOW });
      expect(await kept()).toBeUndefined();
    });

    it("other pictures, please, while the limit is used up: waits, and still knows what not to use", async () => {
      await setVideoStyle(db, { videoId, style: "ad_a", now: NOW });
      await runRenderVideo(base(), { videoId });
      const first = (await row())!.adAssets as { footage: ({ page: string } | null)[] };
      await again();
      const quota = { describePicture: async () => Promise.reject(Object.assign(new Error("quota"), { status: 429 })), readPhotoText: async () => "" };
      await expect(runRenderVideo({ ...base(), vision: quota, drawScenes: false }, { videoId, freshImages: true })).rejects.toThrow("저절로 다시");
      expect(await row()).toMatchObject({ adAssets: { old: { footage: first.footage }, waitId: expect.any(String) } });
      // The retry finds nothing else: the clips it had come back.
      await runRenderVideo({ ...base(), footage: library(0), drawScenes: false }, { videoId, wait: false });
      expect(((await row())!.adAssets as typeof first).footage).toEqual(first.footage);
    });

    it("plan B: makes one clip on top of the footage, and pays only once across re-renders", async () => {
      const clips = { n: 0, generate: async ({ prompt }: { prompt: string }) => { clips.n++; expect(prompt).toMatch(/No text/); return Buffer.from("mp4"); } };
      const deps = base();
      expect(await runRenderVideo({ ...deps, clips }, { videoId })).toMatchObject({ footage: 6, adClip: 1 });
      expect(manifestOf(storage)).toMatchObject({ ad: { clip: true }, props: { ad: { clipScene: 4 } } });
      expect(storage.objects.has(`videos/${code}/ad-clip.mp4`)).toBe(true);
      await again();
      await runRenderVideo({ ...deps, clips }, { videoId });
      expect(clips.n).toBe(1);
      await again();
      await runRenderVideo({ ...deps, clips }, { videoId, freshImages: true });
      expect(clips.n).toBe(2);
      expect(notes).toEqual([]);
    });

    it("plan B without a connected API or without balance becomes plan A, and says so", async () => {
      for (const clips of [null, { generate: async () => Promise.reject(Object.assign(new Error("x"), { name: "AdClipError", status: 402 })) }]) {
        await again();
        await runRenderVideo({ ...base(), clips }, { videoId });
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
      await runRenderVideo({ ...base(), clips }, { videoId });
      expect(manifestOf(storage).ad?.clip).toBe(false);
      fail = false;
      await again();
      await runRenderVideo({ ...base(), clips }, { videoId });
      expect(asked).toEqual([undefined, "r-1"]);
      expect(manifestOf(storage).ad?.clip).toBe(true);
    });

    it("plan B: with an unknown answer it does not pay again by itself; a refused one may retry", async () => {
      let n = 0;
      const failing = (extra: object) => ({ generate: async () => { n++; throw Object.assign(new Error("x"), { name: "AdClipError", status: 502, ...extra }); } });
      await runRenderVideo({ ...base(), clips: failing({ status: 402, rejected: true }) }, { videoId });
      await again();
      await runRenderVideo({ ...base(), clips: failing({}) }, { videoId });
      expect(n).toBe(2);
      await again();
      await runRenderVideo({ ...base(), clips: failing({}) }, { videoId });
      expect(n).toBe(2);
      expect(notes).toHaveLength(3);
      await again();
      await runRenderVideo({ ...base(), clips: failing({}) }, { videoId, freshImages: true });
      expect(n).toBe(3);
    });
  });

  it("explains GitHub errors in Korean", () => {
    expect(describeRenderError(new GithubDispatchError(403, "x"))).toMatch(/GitHub 토큰/);
    expect(describeRenderError(new GithubDispatchError(404, "x"))).toMatch(/render\.yml/);
    expect(describeRenderError(new Error("R2 upload failed: HTTP 500"))).toMatch(/R2/);
  });
});
