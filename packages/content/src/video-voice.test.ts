// Step 11-2: narration (Google TTS free tier) stored in R2. These are the DB and signing parts;
// the TTS and R2 clients live in @repo/video.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { presignR2Url, r2Endpoint, signR2Request } from "./r2-sign";
import {
  TTS_DAILY_CALL_LIMIT,
  TTS_MONTHLY_CALL_LIMIT,
  VIDEO_VOICE_MAX_MS,
  VideoStateError,
  VideoVoiceSchema,
  getAdminVideo,
  getVideoForVoice,
  kstMonthStart,
  saveVideoScript,
  saveVideoVoice,
  ttsUsage,
  videoVoiceKey,
  type VideoScript,
  type VideoVoice,
} from "./videos";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));
const NOW = new Date("2026-11-27T00:00:00Z"); // 09:00 KST

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const script = (productIds: number[]): VideoScript => ({
  hook: "고르기 전에 이것부터",
  scenes: [
    { kind: "intro", narration: "처음 사는 분을 위해 정리했어요.", caption: "고르기 전에" },
    ...productIds.map((productId) => ({ kind: "product" as const, productId, narration: "손질이 쉬워요.", caption: "손질 쉬움" })),
    { kind: "summary", narration: "쓰임새부터 정하세요.", caption: "쓰임새부터" },
  ],
});

const voice = (sceneCount: number): VideoVoice => {
  const scenes = Array.from({ length: sceneCount }, (_, index) => ({ index, startMs: index * 3300, durationMs: 3000 }));
  return { voice: "ko-KR-Chirp3-HD-Orus", sampleRate: 24000, totalMs: sceneCount * 3300 - 300, scenes };
};

describe("video voice DB helpers", () => {
  let db: TestDb;
  let postId: number;
  let productIds: number[];
  let videoId: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seed(db, { now: NOW });
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    postId = post!.id;
    productIds = (await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, postId))).map((r) => r.productId);
    ({ videoId } = await saveVideoScript(db, { postId, script: script(productIds), model: "guide-assembly", now: NOW }));
  });

  it("puts each video's narration under a stable R2 key", async () => {
    expect(videoVoiceKey({ id: 12, code: "K7P" })).toBe("videos/K7P/voice.wav");
  });

  it("returns the script and status a voice job needs", async () => {
    const v = await getVideoForVoice(db, videoId);
    expect(v).toMatchObject({ id: videoId, status: "script" });
    expect(v!.script?.scenes).toHaveLength(productIds.length + 2);
    expect(await getVideoForVoice(db, 999_999)).toBeNull();
  });

  it("stores the voice key, timing and whole-second duration; the admin view reads them back", async () => {
    const vo = voice(productIds.length + 2);
    await saveVideoVoice(db, { videoId, key: "videos/AAA/voice.wav", voice: vo, now: NOW });
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    expect(row).toMatchObject({ voiceUrl: "videos/AAA/voice.wav", durationSec: Math.ceil(vo.totalMs / 1000), updatedAt: NOW });
    expect(VideoVoiceSchema.parse(row!.voiceJson)).toEqual(vo);
    const admin = await getAdminVideo(db, videoId);
    expect(admin!.voice).toEqual(vo);
    expect(admin!.voiceKey).toBe("videos/AAA/voice.wav");
  });

  it("refuses a voice whose scenes do not match the script, or that is too long", async () => {
    await expect(saveVideoVoice(db, { videoId, key: "k", voice: voice(2), now: NOW })).rejects.toThrow(VideoStateError);
    const long = voice(productIds.length + 2);
    long.totalMs = VIDEO_VOICE_MAX_MS + 1;
    await expect(saveVideoVoice(db, { videoId, key: "k", voice: long, now: NOW })).rejects.toThrow(VideoStateError);
  });

  it("only voices videos still at the script stage", async () => {
    await db.update(schema.videos).set({ status: "rendering" }).where(eq(schema.videos.id, videoId));
    await expect(saveVideoVoice(db, { videoId, key: "k", voice: voice(productIds.length + 2), now: NOW })).rejects.toThrow(VideoStateError);
  });

  it("drops the old voice when the script is rewritten (the narration no longer matches)", async () => {
    await saveVideoVoice(db, { videoId, key: "videos/AAA/voice.wav", voice: voice(productIds.length + 2), now: NOW });
    await saveVideoScript(db, { postId, script: script(productIds), model: "guide-assembly", now: NOW });
    const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
    expect(row).toMatchObject({ voiceUrl: null, voiceJson: null, durationSec: null });
  });

  it("counts google-tts calls for today and this month (KST)", async () => {
    const jan = (d: string) => new Date(`${d}+09:00`);
    await db.insert(schema.apiUsage).values([
      { provider: "google-tts", endpoint: "synthesize", status: "sent", calledAt: jan("2026-11-27T08:00:00") },
      { provider: "google-tts", endpoint: "synthesize", status: "sent", calledAt: jan("2026-11-26T23:59:00") },
      { provider: "google-tts", endpoint: "synthesize", status: "sent", calledAt: jan("2026-10-31T23:00:00") },
      { provider: "youtube", endpoint: "search", status: "sent", calledAt: jan("2026-11-27T08:00:00") },
    ]);
    expect(await ttsUsage(db, NOW)).toEqual({ today: 1, month: 2 });
    expect(kstMonthStart(NOW).toISOString()).toBe("2026-10-31T15:00:00.000Z");
  });

  it("keeps the TTS caps far below Google's free tier (1M characters, scenes are at most 120 characters)", () => {
    expect(TTS_MONTHLY_CALL_LIMIT * 120).toBeLessThanOrEqual(300_000);
    expect(TTS_DAILY_CALL_LIMIT).toBeLessThanOrEqual(TTS_MONTHLY_CALL_LIMIT);
  });
});

describe("R2 request signing (S3 SigV4, no network)", () => {
  const creds = { accountId: "a".repeat(32), accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret-example", bucket: "cashpick-media" };

  it("points at the account's R2 endpoint", () => {
    expect(r2Endpoint(creds.accountId)).toBe(`https://${"a".repeat(32)}.r2.cloudflarestorage.com`);
  });

  it("presigns a time-limited GET URL without leaking the secret", () => {
    const url = new URL(presignR2Url(creds, { key: "videos/K7P/voice.wav", expiresSec: 600, now: NOW }));
    expect(url.pathname).toBe("/cashpick-media/videos/K7P/voice.wav");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Credential")).toBe("AKIDEXAMPLE/20261127/auto/s3/aws4_request");
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261127T000000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.toString()).not.toContain("secret-example");
    // Deterministic for the same input, different for another key.
    expect(presignR2Url(creds, { key: "videos/K7P/voice.wav", expiresSec: 600, now: NOW })).toBe(url.toString());
    expect(presignR2Url(creds, { key: "videos/K7Q/voice.wav", expiresSec: 600, now: NOW })).not.toBe(url.toString());
  });

  it("signs a download name into the URL (response-content-disposition, step 13-4)", () => {
    const plain = presignR2Url(creds, { key: "videos/K7P/video.mp4", expiresSec: 3600, now: NOW });
    const raw = presignR2Url(creds, { key: "videos/K7P/video.mp4", expiresSec: 3600, now: NOW, responseContentDisposition: 'attachment; filename="cashpick-K7P.mp4"' });
    const url = new URL(raw);
    expect(url.searchParams.get("response-content-disposition")).toBe('attachment; filename="cashpick-K7P.mp4"');
    // Part of the signature: the URL differs from the plain one in its signature too.
    expect(url.searchParams.get("X-Amz-Signature")).not.toBe(new URL(plain).searchParams.get("X-Amz-Signature"));
    // The canonical query is sorted: the parameter sits after the X-Amz-* ones.
    const names = raw.split("?")[1]!.split("&").map((kv) => kv.split("=")[0]);
    expect(names.indexOf("response-content-disposition")).toBeGreaterThan(names.indexOf("X-Amz-SignedHeaders"));
    expect(names.at(-1)).toBe("X-Amz-Signature");
  });

  it("signs a PUT with the payload hash", () => {
    const body = Buffer.from("hello");
    const { url, headers } = signR2Request(creds, { method: "PUT", key: "x/y.wav", body, contentType: "audio/wav", now: NOW });
    expect(url).toBe(`https://${"a".repeat(32)}.r2.cloudflarestorage.com/cashpick-media/x/y.wav`);
    expect(headers["x-amz-content-sha256"]).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261127\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(JSON.stringify(headers)).not.toContain("secret-example");
  });
});
