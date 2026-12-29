// Step 11-2: narration with Google Cloud TTS (free tier) and upload to R2. Fake fetch only.
import { PGlite } from "@electric-sql/pglite";
import { AD_OUTRO_TEXT, TTS_DAILY_CALL_LIMIT, ttsUsage, type VideoScript } from "@repo/content";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DailyLimitError } from "../references/usage";
import { GoogleTtsError, createGoogleTts, createMockTts, type Tts } from "./google-tts";
import { createMemoryStorage, createR2Storage, createVoiceClients } from "./clients";
import { AD_USE_PAUSE_MAX_MS, SCENE_PAUSE_MS, synthesizeVoice } from "./synthesize";
import { buildWav, parseWav, pcmDurationMs, silence } from "./wav";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-12-17T03:00:00Z"); // 12:00 KST
const KEY = "AIzaTestKeyForUnitTests000000000";
const RATE = 24_000;

const script: VideoScript = {
  hook: "고르기 전에",
  scenes: [
    { kind: "intro", narration: "처음 사는 분을 위해 정리했어요.", caption: "고르기 전에" },
    { kind: "product", productId: 1, narration: "첫 번째 상품은 손질이 쉬워요.", caption: "손질 쉬움" },
    { kind: "product", productId: 2, narration: "두 번째 상품은 가벼워요.", caption: "가벼움" },
    { kind: "compare", narration: "관리 방법을 비교해 보세요.", caption: "관리 비교" },
    { kind: "summary", narration: "쓰임새부터 정하세요.", caption: "쓰임새부터" },
  ],
};

/** A TTS that returns `ms` of silence per call and records the texts. */
function fakeTts(ms = 1000): Tts & { texts: string[] } {
  const texts: string[] = [];
  return {
    voice: "ko-KR-Chirp3-HD-Orus",
    sampleRate: RATE,
    texts,
    async synthesize(text) {
      texts.push(text);
      return silence(ms, RATE);
    },
  };
}

describe("wav helpers", () => {
  it("builds a 16-bit mono WAV that parses back to the same samples", () => {
    const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
    const wav = buildWav(pcm, RATE);
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.subarray(8, 12).toString()).toBe("WAVE");
    const parsed = parseWav(wav);
    expect(parsed).toMatchObject({ sampleRate: RATE, channels: 1, bitsPerSample: 16 });
    expect(Buffer.compare(parsed.data, pcm)).toBe(0);
  });

  it("measures PCM length in milliseconds and makes silence of a given length", () => {
    expect(pcmDurationMs(silence(1500, RATE), RATE)).toBe(1500);
    expect(silence(250, RATE).length).toBe(250 * 24 * 2);
  });

  it("rejects data that is not a PCM WAV", () => {
    expect(() => parseWav(Buffer.from("not a wav file at all, really"))).toThrow();
  });
});

describe("createGoogleTts", () => {
  it("asks for LINEAR16 Korean speech with the key in a header and returns the PCM samples", async () => {
    const pcm = silence(400, RATE);
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ audioContent: buildWav(pcm, RATE).toString("base64") }), { status: 200 }),
    );
    const tts = createGoogleTts({ apiKey: KEY, voice: "ko-KR-Chirp3-HD-Orus", fetch });
    const out = await tts.synthesize("안녕하세요");
    expect(Buffer.compare(out, pcm)).toBe(0);

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://texttospeech.googleapis.com/v1/text:synthesize");
    expect(url).not.toContain(KEY);
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
    expect(JSON.parse(String(init!.body))).toEqual({
      input: { text: "안녕하세요" },
      voice: { languageCode: "ko-KR", name: "ko-KR-Chirp3-HD-Orus" },
      // 1.5x speed (operator request 2026-12-18); pitch unchanged.
      audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: RATE, speakingRate: 1.5 },
    });
  });

  it("turns an HTTP error into GoogleTtsError without the key", async () => {
    const fetch = async () => new Response(JSON.stringify({ error: { message: `API key ${KEY} not valid` } }), { status: 403 });
    const err = await createGoogleTts({ apiKey: KEY, voice: "v", fetch }).synthesize("x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleTtsError);
    expect((err as GoogleTtsError).status).toBe(403);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it("the mock returns silence roughly as long as the text would take to read", async () => {
    const pcm = await createMockTts().synthesize("가".repeat(33)); // 33 characters at 8.25/s = 4 seconds
    expect(pcmDurationMs(pcm, RATE)).toBe(4000);
  });
});

describe("synthesizeVoice", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("voices each scene once, joins them with a short pause and returns the timing", async () => {
    const tts = fakeTts(1000);
    const { wav, voice } = await synthesizeVoice({ db, tts, script, now: NOW });
    expect(tts.texts).toEqual(script.scenes.map((s) => s.narration));
    expect(voice.scenes).toEqual(
      script.scenes.map((_, index) => ({ index, startMs: index * (1000 + SCENE_PAUSE_MS), durationMs: 1000 })),
    );
    expect(voice.totalMs).toBe(5 * 1000 + 4 * SCENE_PAUSE_MS);
    expect(voice).toMatchObject({ voice: "ko-KR-Chirp3-HD-Orus", sampleRate: RATE });
    expect(pcmDurationMs(parseWav(wav).data, RATE)).toBe(voice.totalMs);
  });

  it("an ad script gets the fixed comparison line after its last scene", async () => {
    const tts = fakeTts(1000);
    const moment = "She looks at the counter with both hands on it";
    const ad = { person: "woman_30s" as const, place: "kitchen" as const, cover: moment, frames: Array<string>(7).fill(moment), useLoop: false };
    const { wav, voice } = await synthesizeVoice({ db, tts, script: { ...script, ad }, now: NOW });
    expect(tts.texts.at(-1)).toBe(AD_OUTRO_TEXT);
    expect(voice.scenes).toHaveLength(5);
    expect(voice.outro).toEqual({ startMs: voice.totalMs + SCENE_PAUSE_MS, durationMs: 1000 });
    expect(pcmDurationMs(parseWav(wav).data, RATE)).toBe(voice.totalMs + SCENE_PAUSE_MS + 1000);
    expect(await ttsUsage(db, NOW)).toEqual({ today: 6, month: 6 });
  });

  it.each([
    [900, AD_USE_PAUSE_MAX_MS],
    [1500, 500],
    [2500, SCENE_PAUSE_MS],
  ])("an ad's use scene of %i ms is followed by a pause of %i ms", async (ms, pause) => {
    const moment = "She looks at the counter with both hands on it";
    const ad = { person: "woman_30s" as const, place: "kitchen" as const, cover: moment, frames: Array<string>(7).fill(moment), useLoop: true };
    const long = { ...script, scenes: [...script.scenes, script.scenes[4]!, script.scenes[4]!] };
    const { wav, voice } = await synthesizeVoice({ db, tts: fakeTts(ms), script: { ...long, ad }, now: NOW });
    const gaps = voice.scenes.slice(1).map((s, i) => s.startMs - voice.scenes[i]!.startMs - ms);
    expect(gaps).toEqual([SCENE_PAUSE_MS, SCENE_PAUSE_MS, SCENE_PAUSE_MS, SCENE_PAUSE_MS, pause, SCENE_PAUSE_MS]);
    expect(pcmDurationMs(parseWav(wav).data, RATE)).toBe(voice.outro!.startMs + voice.outro!.durationMs);
  });

  it("records every call in api_usage before sending it", async () => {
    await synthesizeVoice({ db, tts: fakeTts(), script, now: NOW });
    expect(await ttsUsage(db, NOW)).toEqual({ today: 5, month: 5 });
  });

  it("stops before calling Google when today's cap would be exceeded", async () => {
    await db.insert(schema.apiUsage).values(
      Array.from({ length: TTS_DAILY_CALL_LIMIT - 2 }, () => ({ provider: "google-tts", endpoint: "synthesize", status: "sent", calledAt: NOW })),
    );
    const tts = fakeTts();
    await expect(synthesizeVoice({ db, tts, script, now: NOW })).rejects.toThrow(DailyLimitError);
    expect(tts.texts).toEqual([]);
  });
});

describe("storage", () => {
  it("memory storage keeps what was put", async () => {
    const s = createMemoryStorage();
    await s.put("a/b.wav", Buffer.from("x"), "audio/wav");
    expect(s.objects.get("a/b.wav")?.contentType).toBe("audio/wav");
  });

  it("R2 storage PUTs a signed request and throws on an error status", async () => {
    const creds = { accountId: "a".repeat(32), accessKeyId: "AK", secretAccessKey: "SK-secret", bucket: "cashpick-media" };
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("", { status: 200 }));
    await createR2Storage(creds, { fetch, now: () => NOW }).put("videos/K7P/voice.wav", Buffer.from("x"), "audio/wav");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://${"a".repeat(32)}.r2.cloudflarestorage.com/cashpick-media/videos/K7P/voice.wav`);
    expect(init!.method).toBe("PUT");
    expect((init!.headers as Record<string, string>).authorization).toMatch(/^AWS4-HMAC-SHA256 /);

    const failing = async () => new Response("<Error>AccessDenied</Error>", { status: 403 });
    await expect(createR2Storage(creds, { fetch: failing }).put("k", Buffer.from("x"), "audio/wav")).rejects.toThrow(/403/);
  });
});

describe("createVoiceClients", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });
  const full = {
    GOOGLE_TTS_API_KEY: KEY,
    R2_ACCOUNT_ID: "a".repeat(32),
    R2_ACCESS_KEY_ID: "AK",
    R2_SECRET_ACCESS_KEY: "SK",
    R2_BUCKET: "cashpick-media",
  };

  it("uses Google TTS and R2 when the keys are set", () => {
    const c = createVoiceClients(db, full);
    expect(c.mock).toBe(false);
    expect(c.tts.voice).toBe("ko-KR-Chirp3-HD-Orus");
  });

  it("falls back to a silent mock and memory storage in development", () => {
    expect(createVoiceClients(db, {}).mock).toBe(true);
  });

  it("refuses to run without keys in production (no silent videos in the real bucket)", () => {
    expect(() => createVoiceClients(db, { NODE_ENV: "production" })).toThrow(/GOOGLE_TTS_API_KEY|R2_/);
    expect(() => createVoiceClients(db, { ...full, NODE_ENV: "production", R2_BUCKET: "" })).toThrow(/R2_/);
  });

  it("lets GOOGLE_TTS_VOICE pick another Korean voice", () => {
    expect(createVoiceClients(db, { ...full, GOOGLE_TTS_VOICE: "ko-KR-Chirp3-HD-Kore" }).tts.voice).toBe("ko-KR-Chirp3-HD-Kore");
  });
});
