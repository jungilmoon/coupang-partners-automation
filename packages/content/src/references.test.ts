// Step 10: reference analyses (text only). URL parsing, analysis schema and DB helpers.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import {
  REFERENCE_METADATA_TTL_DAYS,
  ReferenceAnalysisSchema,
  ReferenceInputError,
  addManualReference,
  findLongQuote,
  getReference,
  insertSearchReferences,
  listReferences,
  markReferenceAnalyzed,
  markReferenceFailed,
  parseYoutubeVideoId,
  purgeExpiredYoutubeCache,
  purgeStaleReferenceMetadata,
  referenceUsageToday,
  resetReferenceForRetry,
  saveReferenceMetadata,
  youtubeWatchUrl,
  type ReferenceAnalysis,
} from "./references";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-12-11T00:00:00Z");
const ID = "dQw4w9WgXcQ";

export const VALID_ANALYSIS: ReferenceAnalysis = {
  hookType: "문제 제기",
  hook: "첫 2초에 좁은 주방에서 물건이 쏟아지는 장면으로 불편을 먼저 보여 준다.",
  sceneCount: 7,
  avgCutSec: 2.5,
  structure: [
    { role: "문제 상황", seconds: 3 },
    { role: "제품 등장", seconds: 4 },
    { role: "사용 장면", seconds: 12 },
    { role: "마무리와 안내", seconds: 4 },
  ],
  subtitleStyle: "화면 가운데 굵은 흰 글씨에 검은 테두리, 핵심 단어만 노란색으로 강조",
  highlightedFeatures: ["접이식 보관", "한 손 조작"],
  cta: "마지막 3초에 프로필 링크를 확인하라는 자막을 띄운다.",
  takeaways: ["첫 장면에서 불편을 보여 주고 바로 해결 장면으로 넘어간다.", "컷을 2~3초로 짧게 유지한다."],
};

describe("parseYoutubeVideoId", () => {
  it.each([
    [`https://www.youtube.com/shorts/${ID}`, ID],
    [`https://youtube.com/shorts/${ID}?feature=share`, ID],
    [`https://m.youtube.com/shorts/${ID}`, ID],
    [`https://youtu.be/${ID}`, ID],
    [`https://youtu.be/${ID}?si=abc`, ID],
    [`https://www.youtube.com/watch?v=${ID}`, ID],
    [`https://www.youtube.com/watch?v=${ID}&t=10s`, ID],
    [`  https://www.youtube.com/shorts/${ID}  `, ID],
  ])("accepts %s", (url, id) => {
    expect(parseYoutubeVideoId(url)).toBe(id);
  });

  it.each([
    ["http (not https)", `http://www.youtube.com/shorts/${ID}`],
    ["lookalike host", `https://www.youtube.com.evil.kr/shorts/${ID}`],
    ["other host", `https://vimeo.com/shorts/${ID}`],
    ["id too short", "https://youtu.be/abc"],
    ["id with bad chars", "https://youtu.be/dQw4w9WgX!Q"],
    ["channel page", "https://www.youtube.com/@someone"],
    ["watch without v", "https://www.youtube.com/watch?list=abc"],
    ["not a url", "dQw4w9WgXcQ"],
    ["empty", ""],
  ])("rejects %s", (_label, url) => {
    expect(parseYoutubeVideoId(url)).toBeNull();
  });

  it("builds the canonical watch URL", () => {
    expect(youtubeWatchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });
});

describe("ReferenceAnalysisSchema", () => {
  it("accepts a valid analysis", () => {
    expect(ReferenceAnalysisSchema.parse(VALID_ANALYSIS)).toEqual(VALID_ANALYSIS);
  });

  it.each([
    ["missing hook", { ...VALID_ANALYSIS, hook: undefined }],
    ["hook too long", { ...VALID_ANALYSIS, hook: "가".repeat(201) }],
    ["scene count zero", { ...VALID_ANALYSIS, sceneCount: 0 }],
    ["scene count not integer", { ...VALID_ANALYSIS, sceneCount: 2.5 }],
    ["negative cut length", { ...VALID_ANALYSIS, avgCutSec: -1 }],
    ["too many features", { ...VALID_ANALYSIS, highlightedFeatures: Array.from({ length: 9 }, () => "기능") }],
    ["empty takeaways", { ...VALID_ANALYSIS, takeaways: [] }],
    ["unknown field (e.g. a transcript)", { ...VALID_ANALYSIS, transcript: "대사 전체" }],
  ])("rejects %s", (_label, value) => {
    expect(ReferenceAnalysisSchema.safeParse(value).success).toBe(false);
  });

  it("rejects an analysis that quotes a long line of dialogue", () => {
    const quoted = { ...VALID_ANALYSIS, hook: "첫 장면에서 \"이거 하나면 주방 정리가 끝납니다 여러분\"이라고 말한다." };
    expect(ReferenceAnalysisSchema.safeParse(quoted).success).toBe(false);
  });

  it("allows a short quoted word", () => {
    const short = { ...VALID_ANALYSIS, hook: "첫 장면에 \"꿀템\"이라는 큰 자막을 띄운다." };
    expect(ReferenceAnalysisSchema.safeParse(short).success).toBe(true);
  });
});

describe("findLongQuote", () => {
  it.each([
    ['"이거 하나면 주방 정리가 끝납니다 여러분"', true],
    ["“이거 하나면 주방 정리가 끝납니다 여러분”", true],
    ["「이거 하나면 주방 정리가 끝납니다 여러분」", true],
    ["'이거 하나면 주방 정리가 끝납니다 여러분'", true],
    ['"꿀템"', false],
    ["따옴표 없는 긴 설명 문장은 괜찮습니다. 따옴표 없는 긴 설명 문장은 괜찮습니다.", false],
  ])("%s → %s", (text, expected) => {
    expect(findLongQuote(text) !== null).toBe(expected);
  });
});

describe("reference DB helpers", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("addManualReference creates a pending manual row from a pasted URL", async () => {
    const r = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    expect(r.created).toBe(true);
    const row = await getReference(db, r.id);
    expect(row).toMatchObject({ youtubeVideoId: ID, source: "manual", status: "pending", analysis: null });
  });

  it("addManualReference returns the existing row instead of a duplicate", async () => {
    const first = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    const second = await addManualReference(db, { url: `https://www.youtube.com/shorts/${ID}` });
    expect(second).toEqual({ id: first.id, created: false });
    expect(await db.select().from(schema.videoReferences)).toHaveLength(1);
  });

  it("addManualReference rejects a non-YouTube URL", async () => {
    await expect(addManualReference(db, { url: "https://vimeo.com/123" })).rejects.toBeInstanceOf(ReferenceInputError);
  });

  it("insertSearchReferences stores metadata and skips videos already stored", async () => {
    await addManualReference(db, { url: `https://youtu.be/${ID}` });
    const videos = [
      { videoId: ID, title: "기존", channelTitle: "c", durationSec: 30, viewCount: 10, publishedAt: new Date("2026-10-01T00:00:00Z") },
      { videoId: "aaaaaaaaaaa", title: "새 영상", channelTitle: "채널", durationSec: 45, viewCount: 12345, publishedAt: new Date("2026-11-01T00:00:00Z") },
    ];
    const ids = await insertSearchReferences(db, { keyword: "주방 정리", videos, now: NOW });
    expect(ids).toHaveLength(1);
    const row = await getReference(db, ids[0]!);
    expect(row).toMatchObject({
      youtubeVideoId: "aaaaaaaaaaa",
      source: "search",
      keyword: "주방 정리",
      title: "새 영상",
      channelTitle: "채널",
      durationSec: 45,
      viewCount: 12345,
      status: "pending",
    });
    expect(row!.metadataFetchedAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("saveReferenceMetadata fills metadata for a pasted URL", async () => {
    const { id } = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    await saveReferenceMetadata(db, id, {
      videoId: ID,
      title: "제목",
      channelTitle: "채널",
      durationSec: 50,
      viewCount: 99,
      publishedAt: new Date("2026-11-01T00:00:00Z"),
    }, NOW);
    expect(await getReference(db, id)).toMatchObject({ title: "제목", durationSec: 50, viewCount: 99 });
  });

  it("markReferenceAnalyzed stores the validated analysis and model; markReferenceFailed stores the error", async () => {
    const { id } = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    await markReferenceFailed(db, id, "boom");
    expect(await getReference(db, id)).toMatchObject({ status: "failed", error: "boom" });

    await markReferenceAnalyzed(db, id, { analysis: VALID_ANALYSIS, model: "gemini-test", now: NOW });
    const row = await getReference(db, id);
    expect(row).toMatchObject({ status: "analyzed", analysis: VALID_ANALYSIS, model: "gemini-test", error: null });
    expect(row!.analyzedAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("markReferenceAnalyzed refuses an invalid analysis", async () => {
    const { id } = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    await expect(
      markReferenceAnalyzed(db, id, { analysis: { ...VALID_ANALYSIS, sceneCount: 0 } as ReferenceAnalysis, model: "m", now: NOW }),
    ).rejects.toThrow();
    expect(await getReference(db, id)).toMatchObject({ status: "pending" });
  });

  it("resetReferenceForRetry puts a failed reference back to pending", async () => {
    const { id } = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    await markReferenceFailed(db, id, "boom");
    await resetReferenceForRetry(db, id);
    expect(await getReference(db, id)).toMatchObject({ status: "pending", error: null });
  });

  it("listReferences returns newest first", async () => {
    const a = await addManualReference(db, { url: `https://youtu.be/${ID}` });
    const b = await addManualReference(db, { url: "https://youtu.be/bbbbbbbbbbb" });
    await db.update(schema.videoReferences).set({ createdAt: new Date("2026-12-01T00:00:00Z") }).where(eq(schema.videoReferences.id, a.id));
    const rows = await listReferences(db);
    expect(rows.map((r) => r.id)).toEqual([b.id, a.id]);
  });

  it(`purgeStaleReferenceMetadata clears YouTube metadata older than ${REFERENCE_METADATA_TTL_DAYS} days but keeps the analysis`, async () => {
    const old = new Date(NOW.getTime() - (REFERENCE_METADATA_TTL_DAYS + 1) * 86_400_000);
    const fresh = new Date(NOW.getTime() - 2 * 86_400_000);
    const meta = (videoId: string) => ({ videoId, title: "t", channelTitle: "c", durationSec: 30, viewCount: 5, publishedAt: old });
    const [oldId] = await insertSearchReferences(db, { keyword: "k", videos: [meta("ooooooooooo")], now: old });
    const [freshId] = await insertSearchReferences(db, { keyword: "k", videos: [meta("fffffffffff")], now: fresh });
    await markReferenceAnalyzed(db, oldId!, { analysis: VALID_ANALYSIS, model: "m", now: old });

    expect(await purgeStaleReferenceMetadata(db, NOW)).toBe(1);

    const o = await getReference(db, oldId!);
    expect(o).toMatchObject({ title: null, channelTitle: null, durationSec: null, viewCount: null, publishedAt: null, metadataFetchedAt: null });
    expect(o).toMatchObject({ youtubeVideoId: "ooooooooooo", analysis: VALID_ANALYSIS });
    expect(await getReference(db, freshId!)).toMatchObject({ title: "t", viewCount: 5 });
  });

  it("referenceUsageToday counts today's (KST) YouTube searches and Gemini analyses", async () => {
    const today = new Date("2026-12-10T16:00:00Z"); // 12-11 01:00 KST
    const yesterday = new Date("2026-12-10T14:00:00Z"); // 12-10 23:00 KST
    await db.insert(schema.apiUsage).values([
      { provider: "youtube", endpoint: "search", status: "sent", calledAt: today },
      { provider: "youtube", endpoint: "search", status: "sent", calledAt: yesterday },
      { provider: "youtube", endpoint: "videos", status: "sent", calledAt: today },
      { provider: "gemini", endpoint: "analyze", status: "sent", calledAt: today },
      { provider: "gemini", endpoint: "analyze", status: "sent", calledAt: today },
    ]);
    expect(await referenceUsageToday(db, NOW)).toEqual({ searches: 1, analyses: 2 });
  });

  it("insertSearchReferences uses the time the metadata was fetched (cached results), not the job time", async () => {
    const fetchedAt = new Date(NOW.getTime() - 20 * 3_600_000);
    const [id] = await insertSearchReferences(db, {
      keyword: "k",
      videos: [{ videoId: "ccccccccccc", title: "t", channelTitle: "c", durationSec: 30, viewCount: 1, publishedAt: null, fetchedAt }],
      now: NOW,
    });
    expect((await getReference(db, id!))!.metadataFetchedAt?.toISOString()).toBe(fetchedAt.toISOString());
  });

  it("purgeExpiredYoutubeCache deletes expired YouTube cache rows only", async () => {
    const past = new Date(NOW.getTime() - 1000);
    const future = new Date(NOW.getTime() + 1000);
    await db.insert(schema.apiCache).values([
      { key: "youtube:search:old", value: [], expiresAt: past },
      { key: "youtube:search:fresh", value: [], expiresAt: future },
      { key: "coupang:search:old", value: [], expiresAt: past },
    ]);
    expect(await purgeExpiredYoutubeCache(db, NOW)).toBe(1);
    const keys = (await db.select().from(schema.apiCache)).map((r) => r.key).sort();
    expect(keys).toEqual(["coupang:search:old", "youtube:search:fresh"]);
  });
});
