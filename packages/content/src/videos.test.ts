// Step 11-1: video codes, the video script schema and its automatic checks, and the videos DB helpers.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import * as contentIndex from "./index";
import type { ReferenceAnalysis } from "./references";
import {
  NARRATION_CHARS_PER_SEC,
  TTS_SPEAKING_RATE,
  VIDEO_CODE_ALPHABET,
  VIDEO_CODE_LENGTH,
  VIDEO_SCRIPT_MAX_SEC,
  VideoScriptError,
  VideoScriptSchema,
  VideoStateError,
  estimateNarrationSec,
  generateVideoCode,
  getAdminVideo,
  getPublicVideo,
  listAdminVideos,
  listPublicVideos,
  listVideoCandidatePosts,
  loadVideoScriptInput,
  isScriptRewritable,
  markVideoFailed,
  normalizeVideoCode,
  saveVideoScript,
  validateVideoScript,
  type VideoScript,
  type VideoScriptInput,
} from "./videos";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/** 2026-11-27 09:00 KST, the same clock the worker tests seed with. */
const NOW = new Date("2026-11-27T00:00:00Z");
const LATER = new Date("2026-11-28T00:00:00Z");
const CODE_RE = new RegExp(`^[${VIDEO_CODE_ALPHABET}]{${VIDEO_CODE_LENGTH}}$`);

/** Returns the values in order, then repeats the last one forever. */
function sequence(...values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

/** A video script for the given products: intro, one product scene each, summary. No digits anywhere. */
function makeScript(productIds: number[]): VideoScript {
  return {
    hook: "에어프라이어 고를 때 이것부터 보세요",
    scenes: [
      { kind: "intro", narration: "에어프라이어를 처음 장만한다면 크기와 세척부터 살펴보세요.", caption: "처음 고를 때 볼 점" },
      ...productIds.map((productId) => ({
        kind: "product" as const,
        productId,
        narration: "손질이 쉬워서 매일 쓰기 편한 제품입니다.",
        caption: "손질이 쉬운 제품",
      })),
      { kind: "summary", narration: "자세한 정보는 프로필 링크에서 확인하세요.", caption: "프로필 링크 확인" },
    ],
  };
}

/** Input shaped like loadVideoScriptInput's result for a three-product guide. */
function makeVideoInput(overrides: Partial<VideoScriptInput> = {}): VideoScriptInput {
  return {
    post: {
      id: 1,
      title: "에어프라이어 고르는 법과 추천 5선",
      summary: "바스켓 크기와 세척 편의성을 기준으로 골랐습니다.",
      criteria: [{ name: "바스켓 크기", description: "가족 수에 맞는 용량인지 확인하세요." }],
    },
    products: [
      { productId: 101, name: "에어프라이어 5L", isRocket: true },
      { productId: 102, name: "전기포트 1.7L", isRocket: false },
      { productId: 103, name: "무선 핸드블렌더", isRocket: true },
    ],
    references: [],
    ...overrides,
  };
}

/** Replaces the narration of scene `index` (default: the first product scene). */
function withNarration(script: VideoScript, narration: string, index = 1): VideoScript {
  return { ...script, scenes: script.scenes.map((s, i) => (i === index ? { ...s, narration } : s)) };
}

function validationIssues(raw: unknown, input: VideoScriptInput): string[] {
  try {
    validateVideoScript(raw, input);
  } catch (e) {
    expect(e).toBeInstanceOf(VideoScriptError);
    return (e as VideoScriptError).issues;
  }
  throw new Error("expected validateVideoScript to throw");
}

const ANALYSIS: ReferenceAnalysis = {
  hookType: "문제 제기",
  hook: "첫 2초에 좁은 주방에서 물건이 쏟아지는 장면으로 불편을 먼저 보여 준다.",
  sceneCount: 6,
  avgCutSec: 2.5,
  structure: [
    { role: "문제 상황", seconds: 3 },
    { role: "제품 등장", seconds: 4 },
  ],
  subtitleStyle: "화면 가운데 굵은 흰 글씨에 검은 테두리",
  highlightedFeatures: ["접이식 보관"],
  cta: "마지막 3초에 프로필 링크를 확인하라는 자막을 띄운다.",
  takeaways: ["첫 장면에서 불편을 보여 준다."],
};

describe("video codes", () => {
  it("use 3 upper-case letters and digits without look-alike characters (0, O, 1, I, L)", () => {
    expect(VIDEO_CODE_ALPHABET).toBe("ABCDEFGHJKMNPQRSTUVWXYZ23456789");
    expect(VIDEO_CODE_LENGTH).toBe(3);
    for (const c of ["0", "O", "1", "I", "L"]) expect(VIDEO_CODE_ALPHABET).not.toContain(c);
  });

  it("generateVideoCode draws every character from the alphabet with the injected random", () => {
    expect(generateVideoCode(() => 0)).toBe("AAA");
    expect(generateVideoCode(() => 0.999999)).toBe("999");
  });

  it("generateVideoCode defaults to Math.random and always returns a valid code", () => {
    for (let i = 0; i < 200; i++) expect(generateVideoCode()).toMatch(CODE_RE);
  });

  it.each([
    [" k7p ", "K7P"],
    ["K7P", "K7P"],
    ["abc", "ABC"],
    ["99z", "99Z"],
  ])("normalizeVideoCode(%j) → %s", (input, expected) => {
    expect(normalizeVideoCode(input)).toBe(expected);
  });

  it.each([
    ["contains 0", "K0P"],
    ["contains O", "KOP"],
    ["contains 1", "K1P"],
    ["contains I", "KIP"],
    ["contains L", "KLP"],
    ["lower-case l", "klp"],
    ["too short", "AB"],
    ["too long", "ABCD"],
    ["empty", ""],
    ["spaces only", "   "],
    ["punctuation", "K-P"],
    ["inner space", "K 7P"],
    ["hangul", "가나다"],
  ])("normalizeVideoCode rejects %s", (_label, input) => {
    expect(normalizeVideoCode(input)).toBeNull();
  });
});

describe("VideoScriptSchema", () => {
  const valid = makeScript([101, 102, 103]);

  it("accepts a script with 5..7 scenes", () => {
    expect(VideoScriptSchema.parse(valid)).toEqual(valid);
    expect(VideoScriptSchema.safeParse(makeScript([101, 102, 103, 104, 105])).success).toBe(true); // 7 scenes
  });

  it("trims text fields", () => {
    const padded = { ...valid, hook: `  ${valid.hook}  ` };
    expect(VideoScriptSchema.parse(padded).hook).toBe(valid.hook);
  });

  it.each([
    ["4 scenes", makeScript([101, 102])],
    ["8 scenes", makeScript([101, 102, 103, 104, 105, 106])],
    ["empty hook", { ...valid, hook: "   " }],
    ["hook over 40 chars", { ...valid, hook: "가".repeat(41) }],
    ["narration over 120 chars", withNarration(valid, "가".repeat(121))],
    ["empty narration", withNarration(valid, "  ")],
    ["caption over 24 chars", { ...valid, scenes: valid.scenes.map((s, i) => (i === 0 ? { ...s, caption: "가".repeat(25) } : s)) }],
    ["unknown scene kind", { ...valid, scenes: valid.scenes.map((s, i) => (i === 0 ? { ...s, kind: "outro" } : s)) }],
    ["product scene without productId", { ...valid, scenes: valid.scenes.map((s, i) => (i === 1 ? { ...s, productId: undefined } : s)) }],
    ["intro scene with a productId", { ...valid, scenes: valid.scenes.map((s, i) => (i === 0 ? { ...s, productId: 101 } : s)) }],
    ["summary scene with a productId", { ...valid, scenes: valid.scenes.map((s, i) => (i === 4 ? { ...s, productId: 101 } : s)) }],
    ["non-integer productId", { ...valid, scenes: valid.scenes.map((s, i) => (i === 1 ? { ...s, productId: 1.5 } : s)) }],
    ["zero productId", { ...valid, scenes: valid.scenes.map((s, i) => (i === 1 ? { ...s, productId: 0 } : s)) }],
    ["a price field on a scene", { ...valid, scenes: valid.scenes.map((s, i) => (i === 1 ? { ...s, price: 39900 } : s)) }],
    ["an unknown top-level key", { ...valid, durationSec: 40 }],
  ])("rejects %s", (_label, value) => {
    expect(VideoScriptSchema.safeParse(value).success).toBe(false);
  });
});

describe("estimateNarrationSec", () => {
  it(`counts narration characters without whitespace at ${NARRATION_CHARS_PER_SEC} per second`, () => {
    // Orus at 1.0x reads about 5.5 characters per second (2026-12-17); videos use 1.5x (2026-12-18).
    expect(TTS_SPEAKING_RATE).toBe(1.5);
    expect(NARRATION_CHARS_PER_SEC).toBe(8.25);
    const s = makeScript([101, 102, 103]);
    const chars = { ...s, scenes: s.scenes.map((sc) => ({ ...sc, narration: "가 나".repeat(33) })) }; // 66 chars x 5 = 330
    expect(estimateNarrationSec(chars)).toBe(40);
  });

  it("rounds to one decimal place", () => {
    const s = makeScript([101, 102, 103]);
    const two = { ...s, scenes: s.scenes.map((sc) => ({ ...sc, narration: "가나" })) }; // 10 chars → 1.212…
    expect(estimateNarrationSec(two)).toBe(1.2);
  });
});

describe("validateVideoScript", () => {
  const input = makeVideoInput();
  const valid = makeScript([101, 102, 103]);

  it("returns the parsed script when every check passes", () => {
    expect(validateVideoScript(valid, input)).toEqual(valid);
  });

  it("throws VideoScriptError (with issues) when the schema fails", () => {
    const issues = validationIssues({ hook: "훅" }, input);
    expect(issues.length).toBeGreaterThan(0);
    try {
      validateVideoScript({ hook: "훅" }, input);
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).name).toBe("VideoScriptError");
    }
  });

  it("rejects a product scene that points to a product outside the input", () => {
    const issues = validationIssues(makeScript([101, 102, 103, 999]), input);
    expect(issues.join("\n")).toContain("unknown productId 999");
  });

  it("rejects a script that leaves out an input product", () => {
    const script = makeScript([101, 102, 102]);
    const issues = validationIssues(script, input);
    expect(issues.join("\n")).toContain("missing productId 103");
  });

  it(`accepts narration of exactly ${VIDEO_SCRIPT_MAX_SEC} seconds and rejects longer`, () => {
    expect(VIDEO_SCRIPT_MAX_SEC).toBe(50);
    const fit = { ...valid, scenes: valid.scenes.map((s) => ({ ...s, narration: "가".repeat(82) })) }; // 410 chars = 49.7s
    expect(estimateNarrationSec(fit)).toBeLessThanOrEqual(50);
    expect(() => validateVideoScript(fit, input)).not.toThrow();

    const over = withNarration(fit, "가".repeat(85)); // 413 chars = 50.1s
    expect(estimateNarrationSec(over)).toBeGreaterThan(50);
    expect(validationIssues(over, input).length).toBeGreaterThan(0);
  });

  it.each([
    ["39,900원", "지금은 39,900원에 살 수 있습니다."],
    ["3만 원", "3만 원대로 장만할 수 있습니다."],
    ["4만9천원", "4만9천원이면 충분합니다."],
  ])("always rejects a money amount (%s) in the narration: videos outlive prices", (_label, narration) => {
    expect(validationIssues(withNarration(valid, narration), input).length).toBeGreaterThan(0);
  });

  it("rejects a money amount even when the number appears in the input", () => {
    // 5 is in the title ("추천 5선") and a product name ("5L"), but "5원" is still a price.
    expect(validationIssues(withNarration(valid, "단돈 5원 차이입니다."), input).length).toBeGreaterThan(0);
  });

  it.each([
    ["hook", { ...valid, hook: "만 원대 꿀템 39,900원" }],
    ["caption", { ...valid, scenes: valid.scenes.map((s, i) => (i === 1 ? { ...s, caption: "단돈 9,900원" } : s)) }],
  ])("rejects a money amount in the %s", (_field, script) => {
    expect(validationIssues(script, input).length).toBeGreaterThan(0);
  });

  it("rejects a number that is not in the post title or product names", () => {
    expect(validationIssues(withNarration(valid, "하루 12시간을 써도 거뜬합니다."), input).length).toBeGreaterThan(0);
    const captioned = { ...valid, scenes: valid.scenes.map((s, i) => (i === 2 ? { ...s, caption: "소음 40dB" } : s)) };
    expect(validationIssues(captioned, input).length).toBeGreaterThan(0);
  });

  it("allows numbers taken from the post title and product names", () => {
    const script = withNarration(valid, "5L 바스켓이라 넉넉하고, 1.7L 포트와 함께 쓰기 좋습니다.");
    expect(() => validateVideoScript(script, input)).not.toThrow();
  });

  it.each([
    ["an exaggerated claim", "무조건 만족하실 제품입니다."],
    ["a self-written disclosure", "이 영상은 쿠팡 파트너스 활동으로 수수료를 제공받습니다."],
    ["an internal product number", "5번 상품이 가장 좋습니다."],
  ])("rejects %s (forbidden words)", (_label, narration) => {
    expect(validationIssues(withNarration(valid, narration), input).length).toBeGreaterThan(0);
  });

  it("reports several problems at once", () => {
    const bad = withNarration(makeScript([101, 102, 999]), "무조건 39,900원입니다.");
    const issues = validationIssues(bad, input);
    expect(issues.length).toBeGreaterThanOrEqual(3); // unknown 999, missing 103, money/forbidden
  });
});

describe("videos DB helpers", () => {
  let db: TestDb;
  let fryerId: number; // published (seed)
  let campingId: number; // in_review (seed)
  let fryerProducts: number[];
  let campingProducts: number[];

  async function postId(slug: string) {
    const [p] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.slug, slug));
    return p!.id;
  }
  async function productIdsOf(id: number) {
    const rows = await db
      .select({ productId: schema.postProducts.productId })
      .from(schema.postProducts)
      .where(eq(schema.postProducts.postId, id))
      .orderBy(asc(schema.postProducts.rank));
    return rows.map((r) => r.productId);
  }
  async function videoOf(id: number) {
    const [v] = await db.select().from(schema.videos).where(eq(schema.videos.postId, id));
    return v;
  }
  async function publish(id: number, publishedAt: Date) {
    await db.update(schema.posts).set({ status: "published", publishedAt }).where(eq(schema.posts.id, id));
  }
  async function setVideo(id: number, values: Partial<typeof schema.videos.$inferInsert>) {
    await db.update(schema.videos).set(values).where(eq(schema.videos.postId, id));
  }

  beforeEach(async () => {
    db = await createTestDb();
    await seed(db, { now: NOW });
    fryerId = await postId("air-fryer-guide");
    campingId = await postId("winter-camping-guide");
    fryerProducts = await productIdsOf(fryerId);
    campingProducts = await productIdsOf(campingId);
  });

  it("are exported from the package index", () => {
    expect(contentIndex.saveVideoScript).toBe(saveVideoScript);
    expect(contentIndex.validateVideoScript).toBe(validateVideoScript);
    expect(contentIndex.getPublicVideo).toBe(getPublicVideo);
    expect(contentIndex.VideoScriptSchema).toBe(VideoScriptSchema);
    expect(contentIndex.VideoStateError).toBe(VideoStateError);
  });

  describe("loadVideoScriptInput", () => {
    it("loads a published post's title, summary, criteria and products in rank order, without prices", async () => {
      const input = await loadVideoScriptInput(db, fryerId);
      const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, fryerId));
      const body = post!.bodyJson as { summary: string; criteria: { name: string; description: string }[] };

      expect(input).not.toBeNull();
      expect(input!.post).toEqual({ id: fryerId, title: "에어프라이어 고르는 법과 추천 5선", summary: body.summary, criteria: body.criteria });
      expect(input!.products.map(({ productId, name, isRocket }) => ({ productId, name, isRocket }))).toEqual([
        { productId: fryerProducts[0], name: "에어프라이어 5L", isRocket: true },
        { productId: fryerProducts[1], name: "전기포트 1.7L", isRocket: false },
        { productId: fryerProducts[2], name: "무선 핸드블렌더", isRocket: true },
        { productId: fryerProducts[3], name: "스테인리스 냄비 3종", isRocket: false },
        { productId: fryerProducts[4], name: "실리콘 조리도구 세트", isRocket: true },
      ]);
      // The guide's own words for each product feed the free script assembly.
      const guideProducts = (post!.bodyJson as { products: { productId: number; bestFor: string; pros: string[] }[] }).products;
      for (const p of input!.products) {
        const g = guideProducts.find((x) => x.productId === p.productId)!;
        expect(p.bestFor).toBe(g.bestFor);
        expect(p.pros).toEqual(g.pros);
      }
      expect(JSON.stringify(input)).not.toMatch(/price/i);
      expect(input!.references).toEqual([]);
    });

    it("returns null for a post that is not published", async () => {
      expect(await loadVideoScriptInput(db, campingId)).toBeNull();
      await db.update(schema.posts).set({ status: "unpublished" }).where(eq(schema.posts.id, fryerId));
      expect(await loadVideoScriptInput(db, fryerId)).toBeNull();
    });

    it("returns null for a post that does not exist", async () => {
      expect(await loadVideoScriptInput(db, 999_999)).toBeNull();
    });

    it("uses the format fields of the 3 newest valid analyzed references only", async () => {
      const at = (day: number) => new Date(`2026-11-${String(day).padStart(2, "0")}T00:00:00Z`);
      await db.insert(schema.videoReferences).values([
        { youtubeVideoId: "aaaaaaaaaa1", source: "manual", status: "analyzed", analysis: { ...ANALYSIS, hookType: "훅1" }, analyzedAt: at(1) },
        { youtubeVideoId: "aaaaaaaaaa2", source: "manual", status: "analyzed", analysis: { ...ANALYSIS, hookType: "훅2" }, analyzedAt: at(2) },
        { youtubeVideoId: "aaaaaaaaaa3", source: "manual", status: "analyzed", analysis: { ...ANALYSIS, hookType: "훅3" }, analyzedAt: at(3) },
        { youtubeVideoId: "aaaaaaaaaa4", source: "manual", status: "analyzed", analysis: { ...ANALYSIS, hookType: "훅4" }, analyzedAt: at(4) },
        // Newest, but its analysis does not pass ReferenceAnalysisSchema.
        { youtubeVideoId: "aaaaaaaaaa5", source: "manual", status: "analyzed", analysis: { hookType: "깨진 분석" }, analyzedAt: at(5) },
        { youtubeVideoId: "aaaaaaaaaa6", source: "manual", status: "pending" },
        { youtubeVideoId: "aaaaaaaaaa7", source: "manual", status: "failed", error: "x" },
      ]);

      const input = await loadVideoScriptInput(db, fryerId);
      const format = (hookType: string) => ({
        hookType,
        sceneCount: ANALYSIS.sceneCount,
        avgCutSec: ANALYSIS.avgCutSec,
        subtitleStyle: ANALYSIS.subtitleStyle,
        cta: ANALYSIS.cta,
      });
      expect(input!.references).toEqual([format("훅4"), format("훅3"), format("훅2")]);
    });
  });

  describe("saveVideoScript", () => {
    it("creates a video in status script with a new code", async () => {
      const script = makeScript(fryerProducts);
      const r = await saveVideoScript(db, { postId: fryerId, script, model: "test-model", now: NOW, random: () => 0 });
      expect(r).toEqual({ videoId: expect.any(Number), code: "AAA", created: true });

      const row = await videoOf(fryerId);
      expect(row).toMatchObject({ id: r.videoId, code: "AAA", status: "script", llmModel: "test-model", error: null, scriptJson: script });
      expect(row!.updatedAt.getTime()).toBe(NOW.getTime());
      expect(row!.hookType).toBe("llm");
      await saveVideoScript(db, { postId: fryerId, script, model: "guide-assembly", now: NOW });
      expect((await videoOf(fryerId))!.hookType).toBe("assembled");
    });

    it("uses Math.random by default and still produces a valid code", async () => {
      const r = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW });
      expect(r.code).toMatch(CODE_RE);
    });

    it("draws a new code when the first one is already taken", async () => {
      await publish(campingId, LATER);
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      const r = await saveVideoScript(db, {
        postId: campingId,
        script: makeScript(campingProducts),
        model: "m",
        now: NOW,
        random: sequence(0, 0, 0, 0.999999),
      });
      expect(r.created).toBe(true);
      expect(r.code).toMatch(CODE_RE);
      expect(r.code).not.toBe("AAA");
      expect((await videoOf(campingId))!.code).toBe(r.code);
    });

    it("gives up instead of looping forever when every code collides", async () => {
      await publish(campingId, LATER);
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await expect(
        saveVideoScript(db, { postId: campingId, script: makeScript(campingProducts), model: "m", now: NOW, random: () => 0 }),
      ).rejects.toThrow();
      expect(await videoOf(campingId)).toBeUndefined();
    });

    it("rewrites the script of a video still in status script, keeping its code", async () => {
      const first = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m1", now: NOW, random: () => 0 });
      const createdAt = (await videoOf(fryerId))!.createdAt;
      const next = { ...makeScript(fryerProducts), hook: "새 훅으로 다시 씁니다" };
      const second = await saveVideoScript(db, { postId: fryerId, script: next, model: "m2", now: LATER, random: () => 0.5 });

      expect(second).toEqual({ videoId: first.videoId, code: "AAA", created: false });
      const row = await videoOf(fryerId);
      expect(row).toMatchObject({ code: "AAA", status: "script", llmModel: "m2", error: null, scriptJson: next });
      expect(row!.updatedAt.getTime()).toBe(LATER.getTime());
      expect(row!.createdAt.getTime()).toBe(createdAt.getTime());
      expect(await db.select().from(schema.videos)).toHaveLength(1);
    });

    it("regenerates a failed video: back to script, error cleared, same code", async () => {
      const first = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m1", now: NOW, random: () => 0 });
      await setVideo(fryerId, { status: "failed", error: "대본 점검 실패" });
      const second = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m2", now: LATER });
      expect(second).toEqual({ videoId: first.videoId, code: "AAA", created: false });
      expect(await videoOf(fryerId)).toMatchObject({ status: "script", error: null, llmModel: "m2" });
    });

    it("rewrites a video in review (it was not distributed yet), dropping the stale voice and QA but keeping the old MP4 until a new render", async () => {
      const first = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m1", now: NOW, random: () => 0 });
      await setVideo(fryerId, { status: "in_review", videoUrl: "videos/AAA/video.mp4", voiceUrl: "videos/AAA/voice.wav", qaJson: { autoRetries: 1 } });
      expect(isScriptRewritable("in_review")).toBe(true);
      const second = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m2", now: LATER });
      expect(second).toEqual({ videoId: first.videoId, code: "AAA", created: false });
      expect(await videoOf(fryerId)).toMatchObject({ status: "script", voiceUrl: null, qaJson: null, videoUrl: "videos/AAA/video.mp4", llmModel: "m2" });
    });

    it.each(["rendering", "distributed"] as const)("refuses to overwrite a video in status %s", async (status) => {
      expect(isScriptRewritable(status)).toBe(false);
      const script = makeScript(fryerProducts);
      await saveVideoScript(db, { postId: fryerId, script, model: "m1", now: NOW, random: () => 0 });
      await setVideo(fryerId, { status });

      const err = await saveVideoScript(db, { postId: fryerId, script: { ...script, hook: "덮어쓰기" }, model: "m2", now: LATER }).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(VideoStateError);
      expect((err as Error).message).toMatch(/[가-힣]/);
      expect(await videoOf(fryerId)).toMatchObject({ status, llmModel: "m1", scriptJson: script });
    });
  });

  describe("markVideoFailed", () => {
    it("marks an existing video failed with the error", async () => {
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await markVideoFailed(db, fryerId, "LLM 출력 점검 실패");
      expect(await videoOf(fryerId)).toMatchObject({ status: "failed", error: "LLM 출력 점검 실패", code: "AAA" });
    });

    // 2026-12-28: a republished guide must not hide the video that is already on the platforms.
    it.each(["rendering", "distributed"] as const)("leaves a %s video alone", async (status) => {
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await setVideo(fryerId, { status });
      expect(await markVideoFailed(db, fryerId, "x")).toBe(false);
      expect(await videoOf(fryerId)).toMatchObject({ status, error: null });
    });

    it("does nothing when the post has no video", async () => {
      await markVideoFailed(db, fryerId, "x");
      expect(await db.select().from(schema.videos)).toEqual([]);
    });
  });

  describe("public videos", () => {
    beforeEach(async () => {
      await publish(campingId, new Date("2026-11-26T01:00:00Z"));
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await saveVideoScript(db, { postId: campingId, script: makeScript(campingProducts), model: "m", now: NOW, random: () => 0.999999 });
      await setVideo(fryerId, { createdAt: new Date("2026-11-26T00:00:00Z") });
      await setVideo(campingId, { createdAt: new Date("2026-11-27T00:00:00Z") });
    });

    it("getPublicVideo returns the video of a published post", async () => {
      expect(await getPublicVideo(db, "AAA")).toEqual({
        code: "AAA",
        postId: fryerId,
        postSlug: "air-fryer-guide",
        postTitle: "에어프라이어 고르는 법과 추천 5선",
        createdAt: new Date("2026-11-26T00:00:00Z"),
        rendered: false,
        youtubeId: null,
        productIds: makeScript(fryerProducts).scenes.flatMap((s) => (s.productId === undefined ? [] : [s.productId])),
        footage: [],
      });
    });

    it("credits the stock footage that is in the finished video, once per clip", async () => {
      const credit = { page: "https://coverr.co/videos/table-7", title: "Table" };
      const next = { ...credit, id: "8", link: "https://cdn.coverr.co/videos/o-8/1080p.mp4", page: "https://coverr.co/videos/other-8", startSec: 0 };
      const adAssets = { planHash: "0".repeat(16), footage: [next, null, null, null, null, null], clipScene: null };
      await setVideo(fryerId, { style: "classic", videoUrl: "videos/AAA/video.mp4", adAssets: { ...adAssets, credits: [credit, credit] } });
      expect((await getPublicVideo(db, "AAA"))?.footage).toEqual([credit]);
      expect((await getAdminVideo(db, fryerId))?.stock).toBe(true);
      await setVideo(fryerId, { adAssets });
      expect((await getPublicVideo(db, "AAA"))?.footage).toEqual([]);
    });

    it("getPublicVideo ignores case and surrounding spaces", async () => {
      expect((await getPublicVideo(db, " aaa "))?.postId).toBe(fryerId);
    });

    it.each(["ZZZ", "A0A", "AA", "", "AAAA"])("getPublicVideo returns null for an unknown or invalid code %j", async (code) => {
      expect(await getPublicVideo(db, code)).toBeNull();
    });

    it("still shows a video that is rendering or in review", async () => {
      await setVideo(fryerId, { status: "rendering" });
      expect(await getPublicVideo(db, "AAA")).not.toBeNull();
      await setVideo(fryerId, { status: "in_review" });
      expect(await getPublicVideo(db, "AAA")).not.toBeNull();
    });

    it("hides a failed video", async () => {
      await setVideo(fryerId, { status: "failed", error: "x" });
      expect(await getPublicVideo(db, "AAA")).toBeNull();
      expect((await listPublicVideos(db)).map((v) => v.code)).toEqual(["999"]);
    });

    it.each(["unpublished", "needs_update", "in_review"] as const)("hides the video of a post in status %s", async (status) => {
      await db.update(schema.posts).set({ status }).where(eq(schema.posts.id, fryerId));
      expect(await getPublicVideo(db, "AAA")).toBeNull();
      expect((await listPublicVideos(db)).map((v) => v.code)).toEqual(["999"]);
    });

    it("listPublicVideos lists visible videos newest first, with the same shape", async () => {
      const list = await listPublicVideos(db);
      expect(list).toEqual([
        {
          code: "999",
          postId: campingId,
          postSlug: "winter-camping-guide",
          postTitle: "동계 캠핑 준비물 고르는 법과 추천 5선",
          createdAt: new Date("2026-11-27T00:00:00Z"),
          rendered: false,
          youtubeId: null,
        },
        {
          code: "AAA",
          postId: fryerId,
          postSlug: "air-fryer-guide",
          postTitle: "에어프라이어 고르는 법과 추천 5선",
          createdAt: new Date("2026-11-26T00:00:00Z"),
          rendered: false,
          youtubeId: null,
        },
      ]);
    });

    it("carries the YouTube id only for a public, published YouTube upload (the /links player)", async () => {
      const videoId = (await videoOf(fryerId))!.id;
      const add = (visibility: string, status: "published" | "queued" | "deleted", externalId: string) =>
        db.insert(schema.socialPosts).values({ videoId, platform: "youtube", visibility, caption: "c", status, externalId, publishedAt: NOW });
      await add("private", "published", "PRIVATE1234");
      await add("public", "queued", "QUEUED12345");
      expect((await getPublicVideo(db, "AAA"))?.youtubeId).toBeNull();
      await add("public", "published", "PgVkfYOysPs");
      expect((await getPublicVideo(db, "AAA"))?.youtubeId).toBe("PgVkfYOysPs");
      expect((await listPublicVideos(db)).find((v) => v.code === "AAA")?.youtubeId).toBe("PgVkfYOysPs");
    });

    it("listPublicVideos honours the limit", async () => {
      expect((await listPublicVideos(db, { limit: 1 })).map((v) => v.code)).toEqual(["999"]);
    });
  });

  describe("admin queries", () => {
    it("listAdminVideos lists every video newest first, including failed ones and unpublished posts", async () => {
      await publish(campingId, LATER);
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await saveVideoScript(db, { postId: campingId, script: makeScript(campingProducts), model: "m", now: NOW, random: () => 0.999999 });
      await setVideo(fryerId, { createdAt: new Date("2026-11-27T00:00:00Z"), status: "failed", error: "점검 실패" });
      await setVideo(campingId, { createdAt: new Date("2026-11-26T00:00:00Z") });
      await db.update(schema.posts).set({ status: "unpublished" }).where(eq(schema.posts.id, campingId));

      const list = await listAdminVideos(db);
      expect(list).toEqual([
        {
          id: expect.any(Number),
          code: "AAA",
          status: "failed",
          error: "점검 실패",
          postId: fryerId,
          postTitle: "에어프라이어 고르는 법과 추천 5선",
          createdAt: new Date("2026-11-27T00:00:00Z"),
          updatedAt: NOW,
          qaVerdict: null,
        },
        {
          id: expect.any(Number),
          code: "999",
          status: "script",
          error: null,
          postId: campingId,
          postTitle: "동계 캠핑 준비물 고르는 법과 추천 5선",
          createdAt: new Date("2026-11-26T00:00:00Z"),
          updatedAt: NOW,
          qaVerdict: null,
        },
      ]);
    });

    it("listAdminVideos shows the QA verdict of a finished video", async () => {
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      const report = { checkedAt: NOW.toISOString(), verdict: "pass", technicalFailure: false, items: [], transcript: null };
      await setVideo(fryerId, { status: "in_review", qaJson: { report, autoRetries: 0 } });
      expect((await listAdminVideos(db))[0]).toMatchObject({ status: "in_review", qaVerdict: "pass" });
    });

    it("listAdminVideos is empty without videos", async () => {
      expect(await listAdminVideos(db)).toEqual([]);
    });

    it("getAdminVideo returns the script and the post's products in rank order", async () => {
      const script = makeScript(fryerProducts);
      const { videoId } = await saveVideoScript(db, { postId: fryerId, script, model: "test-model", now: NOW, random: () => 0 });
      const v = await getAdminVideo(db, videoId);
      expect(v).toEqual({
        id: videoId,
        code: "AAA",
        status: "script",
        error: null,
        llmModel: "test-model",
        stock: false,
        postId: fryerId,
        postTitle: "에어프라이어 고르는 법과 추천 5선",
        postSlug: "air-fryer-guide",
        script,
        voice: null,
        voiceKey: null,
        videoKey: null,
        renderedAt: null,
        qa: null,
        style: "classic",
        products: [
          { productId: fryerProducts[0], name: "에어프라이어 5L", hasImage: false, videoImageOptOut: false },
          { productId: fryerProducts[1], name: "전기포트 1.7L", hasImage: false, videoImageOptOut: false },
          { productId: fryerProducts[2], name: "무선 핸드블렌더", hasImage: false, videoImageOptOut: false },
          { productId: fryerProducts[3], name: "스테인리스 냄비 3종", hasImage: false, videoImageOptOut: false },
          { productId: fryerProducts[4], name: "실리콘 조리도구 세트", hasImage: false, videoImageOptOut: false },
        ],
        createdAt: expect.any(Date),
        updatedAt: NOW,
      });
    });

    it("getAdminVideo returns script null when the stored JSON does not pass the schema", async () => {
      const { videoId } = await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      await setVideo(fryerId, { scriptJson: { hook: "깨진 대본" } });
      const v = await getAdminVideo(db, videoId);
      expect(v).not.toBeNull();
      expect(v!.script).toBeNull();
    });

    it("getAdminVideo returns null for an unknown id", async () => {
      expect(await getAdminVideo(db, 999_999)).toBeNull();
    });

    it("listVideoCandidatePosts lists published posts newest first with their video status", async () => {
      expect(await listVideoCandidatePosts(db)).toEqual([
        { id: fryerId, title: "에어프라이어 고르는 법과 추천 5선", publishedAt: new Date("2026-11-25T10:00:00+09:00"), videoStatus: null },
      ]);

      await publish(campingId, LATER);
      await saveVideoScript(db, { postId: fryerId, script: makeScript(fryerProducts), model: "m", now: NOW, random: () => 0 });
      const list = await listVideoCandidatePosts(db);
      expect(list.map((p) => [p.id, p.videoStatus])).toEqual([
        [campingId, null],
        [fryerId, "script"],
      ]);
      expect(list[0]!.publishedAt).toEqual(LATER);
    });
  });
});
