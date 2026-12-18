// Step 11-2: generate-video-voice job (PGlite + seed, fake TTS, memory storage; no network).
import { TTS_DAILY_CALL_LIMIT, VideoVoiceSchema, assembleVideoScript, loadVideoScriptInput, saveVideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { createMemoryStorage, parseWav, silence, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, createSeededDb, postBySlug, type TestDb } from "../test-helpers";
import { describeVoiceError, runGenerateVideoVoice } from "./video-voice";

function fakeTts(): Tts & { calls: number } {
  const t = {
    voice: "ko-KR-Chirp3-HD-Orus",
    sampleRate: 24_000,
    calls: 0,
    async synthesize() {
      t.calls++;
      return silence(2000, 24_000);
    },
  };
  return t;
}

describe("runGenerateVideoVoice", () => {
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
  });

  it("voices every scene, uploads one WAV to R2 and stores the key and timing", async () => {
    const tts = fakeTts();
    const storage = createMemoryStorage();
    const detail = await runGenerateVideoVoice({ db, tts, storage, now: () => NOW }, { videoId });

    expect(tts.calls).toBe(sceneCount);
    const key = `videos/${code}/voice.wav`;
    const obj = storage.objects.get(key);
    expect(obj?.contentType).toBe("audio/wav");
    expect(parseWav(obj!.body).sampleRate).toBe(24_000);

    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    const voice = VideoVoiceSchema.parse(row!.voiceJson);
    expect(row).toMatchObject({ voiceUrl: key, status: "script", error: null });
    expect(voice.scenes).toHaveLength(sceneCount);
    expect(detail).toEqual({ videoId, scenes: sceneCount, durationSec: Math.ceil(voice.totalMs / 1000) });
  });

  it("refuses a video past the script stage without calling TTS", async () => {
    await db.update(schema.videos).set({ status: "rendering" }).where(eq(schema.videos.id, videoId));
    const tts = fakeTts();
    await expect(runGenerateVideoVoice({ db, tts, storage: createMemoryStorage(), now: () => NOW }, { videoId })).rejects.toThrow(/대본 단계/);
    expect(tts.calls).toBe(0);
  });

  it("throws for an unknown video", async () => {
    await expect(runGenerateVideoVoice({ db, tts: fakeTts(), storage: createMemoryStorage(), now: () => NOW }, { videoId: 999_999 })).rejects.toThrow(/찾을 수 없/);
  });

  it("explains a used-up daily cap in Korean on the video row and keeps the script", async () => {
    await db.insert(schema.apiUsage).values(
      Array.from({ length: TTS_DAILY_CALL_LIMIT }, () => ({ provider: "google-tts", endpoint: "synthesize", status: "sent", calledAt: NOW })),
    );
    const tts = fakeTts();
    await expect(runGenerateVideoVoice({ db, tts, storage: createMemoryStorage(), now: () => NOW }, { videoId })).rejects.toThrow();
    expect(tts.calls).toBe(0);
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    expect(row!.status).toBe("script");
    expect(row!.error).toMatch(/오늘 음성 생성 한도/);
    expect(row!.voiceUrl).toBeNull();
  });

  it("does not store a voice when the upload fails", async () => {
    const storage = { put: async () => Promise.reject(new Error("R2 upload failed: HTTP 403")), get: async () => Buffer.alloc(0) };
    await expect(runGenerateVideoVoice({ db, tts: fakeTts(), storage, now: () => NOW }, { videoId })).rejects.toThrow(/403/);
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    expect(row!.voiceUrl).toBeNull();
    expect(row!.error).toMatch(/파일 저장/);
  });
});

describe("describeVoiceError", () => {
  it("turns known failures into Korean sentences", () => {
    expect(describeVoiceError(Object.assign(new Error("x"), { name: "DailyLimitError" }))).toMatch(/오늘 음성 생성 한도/);
    expect(describeVoiceError(Object.assign(new Error("x"), { name: "MonthlyLimitError" }))).toMatch(/이번 달/);
    expect(describeVoiceError(Object.assign(new Error("Google TTS failed: HTTP 403"), { name: "GoogleTtsError", status: 403 }))).toMatch(/Google TTS/);
    expect(describeVoiceError(new Error("R2 upload failed: HTTP 403"))).toMatch(/파일 저장/);
  });
});
