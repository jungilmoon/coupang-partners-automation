// Step 12: qa-video job (PGlite + seed, memory R2, fake Workers AI; no network).
import {
  QaStateSchema,
  RenderManifestSchema,
  assembleVideoScript,
  completeVideoRender,
  loadVideoScriptInput,
  saveVideoScript,
  startVideoRender,
  type QaMeasurements,
} from "@repo/content";
import { schema } from "@repo/db";
import { WorkersAiQaError, createMemoryStorage, silence, type QaAi, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { runRenderVideo } from "./video-render";
import { runQaVideo } from "./video-qa";
import { runGenerateVideoVoice } from "./video-voice";

const tts: Tts = { voice: "ko-KR-Chirp3-HD-Orus", sampleRate: 24_000, synthesize: async () => silence(2000, 24_000) };
const IMG = "https://ads-partners.coupang.com/image1/a.jpg";
const jpeg = () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });

describe("runQaVideo", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let narration: string;
  let storage: ReturnType<typeof createMemoryStorage>;
  let measurements: QaMeasurements;

  beforeEach(async () => {
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    const [first] = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, postId)).orderBy(schema.postProducts.rank);
    await db.update(schema.products).set({ imageUrl: IMG }).where(eq(schema.products.id, first!.productId));
    const script = assembleVideoScript((await loadVideoScriptInput(db, postId))!);
    narration = script.scenes.map((s) => s.narration).join(" ");
    ({ videoId, code } = await saveVideoScript(db, { postId, script, model: "guide-assembly", now: NOW }));
    storage = createMemoryStorage();
    await runGenerateVideoVoice({ db, tts, storage, now: () => NOW }, { videoId });
    await runRenderVideo({ db, now: () => NOW, storage, images: null, dispatcher: { dispatch: async () => undefined }, newId: () => "run-1" }, { videoId });
    const manifest = RenderManifestSchema.parse(JSON.parse(storage.objects.get(`videos/${code}/render.json`)!.body.toString("utf8")));
    const totalSec = (manifest.props.voiceMs + manifest.props.endCardMs) / 1000;
    measurements = { width: 1080, height: 1920, fps: 30, durationSec: totalSec, hasAudio: true, meanDb: -20, silences: [], blackRanges: [], frozenRanges: [] };
    await completeVideoRender(db, { payload: { code, renderId: "run-1", ok: true, measurements }, now: NOW });
  });

  const fakeAi = (over: Partial<QaAi> = {}): QaAi & { photos: number } => {
    const ai = {
      photos: 0,
      transcribe: async () => narration,
      readPhotoText: async () => {
        ai.photos++;
        return "FOOD GLOVES\n500매";
      },
      describePicture: async () => "a table",
      ...over,
    };
    return ai;
  };
  const qaState = async () => QaStateSchema.parse((await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.qaJson);

  it("passes a good video: transcript, product photo and computed checks, and stores the report", async () => {
    const hints: (string | undefined)[] = [];
    const ai = fakeAi({
      transcribe: async (_wav, hint) => {
        hints.push(hint);
        return narration;
      },
    });
    const requeued: number[] = [];
    const detail = await runQaVideo({ db, now: () => NOW, storage, ai, fetch: async () => jpeg(), requeueRender: async (id) => void requeued.push(id) }, { videoId });
    const state = await qaState();
    expect(state.report?.verdict).toBe("pass");
    expect(state.report?.items.map((i) => i.status)).toEqual(Array(8).fill("pass"));
    expect(ai.photos).toBe(1);
    // Whisper gets the product names as said.
    expect(hints[0]).toMatch(/,/);
    expect(detail).toEqual({ videoId, failed: 0, skipped: 0, retried: 0 });
    expect(requeued).toEqual([]);
  });

  it("re-renders once by itself after a render problem, then leaves it to a person", async () => {
    await db
      .update(schema.videos)
      .set({ qaJson: { measurements: { ...measurements, blackRanges: [{ startMs: 5000, endMs: 6000 }] }, autoRetries: 0 } })
      .where(eq(schema.videos.id, videoId));
    const requeued: number[] = [];
    const deps = { db, now: () => NOW, storage, ai: fakeAi(), fetch: async () => jpeg(), requeueRender: async (id: number) => void requeued.push(id) };
    expect((await runQaVideo(deps, { videoId })).retried).toBe(1);
    expect(requeued).toEqual([videoId]);
    expect((await qaState()).autoRetries).toBe(1);
    expect((await runQaVideo(deps, { videoId })).retried).toBe(0);
    expect(requeued).toEqual([videoId]);
  });

  it("flags a price in a product photo and a misread narration without re-rendering", async () => {
    const ai = fakeAi({
      transcribe: async () => "전혀 다른 내용을 읽었어요",
      readPhotoText: async () => "특가 9,900원",
    });
    const requeued: number[] = [];
    await runQaVideo({ db, now: () => NOW, storage, ai, fetch: async () => jpeg(), requeueRender: async (id) => void requeued.push(id) }, { videoId });
    const report = (await qaState()).report!;
    expect(report.verdict).toBe("fail");
    expect(report.items.filter((i) => i.status === "fail").map((i) => i.key)).toEqual(["voice", "screen"]);
    expect(requeued).toEqual([]);
  });

  it("reports the AI checks as skipped without a token or when a call fails", async () => {
    await runQaVideo({ db, now: () => NOW, storage, ai: null, fetch: async () => jpeg(), requeueRender: async () => undefined }, { videoId });
    let report = (await qaState()).report!;
    expect(report.verdict).toBe("pass"); // 12e: only the AI checks are missing
    expect(report.items.find((i) => i.key === "voice")!.status).toBe("skip");
    const failing = fakeAi({
      transcribe: async () => {
        throw new Error("Whisper down");
      },
    });
    await runQaVideo({ db, now: () => NOW, storage, ai: failing, fetch: async () => new Response("", { status: 404 }), requeueRender: async () => undefined }, { videoId });
    report = (await qaState()).report!;
    expect(report.items.find((i) => i.key === "voice")!.status).toBe("skip");
    expect(report.items.find((i) => i.key === "screen")!.status).toBe("skip");
    expect(report.verdict).toBe("pass");
  });

  it("stops calling the AI once the free daily allocation is used up, and says so (12e)", async () => {
    const ai = fakeAi({
      transcribe: async () => {
        throw new WorkersAiQaError(429, "Workers AI whisper failed: HTTP 429 (daily free allocation of 10,000 neurons)");
      },
    });
    await runQaVideo({ db, now: () => NOW, storage, ai, fetch: async () => jpeg(), requeueRender: async () => undefined }, { videoId });
    expect(ai.photos).toBe(0);
    const report = (await qaState()).report!;
    expect(report.items.find((i) => i.key === "voice")!.detail).toMatch(/무료 한도.*24시간/);
    expect(report.items.find((i) => i.key === "screen")!.detail).toMatch(/무료 한도/);
    expect(report.verdict).toBe("pass");
  });

  it("refuses a video that is not rendered", async () => {
    await startVideoRender(db, { videoId, renderId: "run-2", now: new Date(NOW.getTime() + 1) });
    await expect(runQaVideo({ db, now: () => NOW, storage, ai: null, fetch: async () => jpeg(), requeueRender: async () => undefined }, { videoId })).rejects.toThrow(/검수 대기/);
  });
});
