// Step 11-1: generate-video-script job (PGlite + seed, fake LLM; no network).
import {
  VideoScriptError,
  VideoScriptSchema,
  loadVideoScriptInput,
  setVideoStyle,
  validateVideoScript,
  type LlmClient,
  type VideoScriptInput,
} from "@repo/content";
import { schema, setVideoStyleSetting } from "@repo/db";
import { buildVideoScriptUserMessage } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockLlm } from "../llm";
import { NOW, createSeededDb, postBySlug, productIdsOfPost, withProductPhotos, type TestDb } from "../test-helpers";
import { runGenerateVideoScript, videoScriptMode } from "./video-script";

const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$/;
const LATER = new Date(NOW.getTime() + 60 * 60 * 1000);

/** Fake LLM: returns a valid video script for the products in the facts JSON (or `output` when given). */
function fakeVideoLlm(output?: (facts: { products: { productId: number }[] }) => unknown) {
  const calls: string[] = [];
  const llm: LlmClient & { calls: string[] } = {
    model: "fake-video-llm",
    calls,
    complete: vi.fn(async ({ user }: { user: string }) => {
      calls.push(user);
      const json = /```json\s*([\s\S]*?)\s*```/.exec(user)?.[1];
      if (!json) throw new Error("fake LLM: no facts JSON");
      const facts = JSON.parse(json) as { kind: string; products: { productId: number }[] };
      if (facts.kind !== "video-script") throw new Error("fake LLM: not a video-script request");
      if (output) return output(facts);
      return {
        hook: "에어프라이어 고를 때 이것부터 보세요",
        scenes: [
          { kind: "intro", narration: "처음 장만한다면 크기와 세척부터 살펴보세요.", caption: "처음 고를 때 볼 점" },
          ...facts.products.map((p) => ({
            kind: "product",
            productId: p.productId,
            narration: "손질이 쉬워서 매일 쓰기 편합니다.",
            caption: "손질이 쉬운 제품",
          })),
          { kind: "summary", narration: "자세한 정보는 프로필 링크에서 확인하세요.", caption: "프로필 링크 확인" },
        ],
      };
    }),
  };
  return llm;
}

/** Output that leaves out the last product: fails validateVideoScript ("missing productId"). */
const missingProduct = (facts: { products: { productId: number }[] }) => ({
  hook: "빠진 상품이 있는 대본",
  scenes: [
    { kind: "intro", narration: "소개합니다.", caption: "소개" },
    ...facts.products.slice(0, -1).map((p) => ({ kind: "product", productId: p.productId, narration: "좋습니다.", caption: "좋은 제품" })),
    { kind: "summary", narration: "정리합니다.", caption: "정리" },
  ],
});

describe("runGenerateVideoScript", () => {
  let db: TestDb;
  let fryerId: number;

  async function videoOf(postId: number) {
    const [v] = await db.select().from(schema.videos).where(eq(schema.videos.postId, postId));
    return v;
  }

  beforeEach(async () => {
    db = await createSeededDb();
    fryerId = (await postBySlug(db, "air-fryer-guide")).id; // the seed's published post (5 products)
  });

  it("assembles the script from the guide by default, without calling the LLM (free)", async () => {
    const llm = fakeVideoLlm();
    const detail = await runGenerateVideoScript({ db, llm, now: () => NOW }, { postId: fryerId, style: "classic" });
    expect(llm.calls).toHaveLength(0);
    const video = await videoOf(fryerId);
    expect(video).toMatchObject({ status: "script", llmModel: "guide-assembly", error: null });
    expect(detail).toEqual({ videoId: video!.id, scenes: 7 });
    const input = (await loadVideoScriptInput(db, fryerId))!;
    expect(() => validateVideoScript(video!.scriptJson, input)).not.toThrow();
  });

  it("refreshes the public site cache after saving a script, so /links lists the new video", async () => {
    const revalidate = vi.fn(async () => {});
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm", revalidate }, { postId: fryerId, style: "classic" });
    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("refreshes the public site cache when an existing video is marked failed (it leaves /v and /links)", async () => {
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    const revalidate = vi.fn(async () => {});
    await expect(
      runGenerateVideoScript({ db, llm: fakeVideoLlm(missingProduct), now: () => LATER, scriptMode: "llm", revalidate }, { postId: fryerId, style: "classic" }),
    ).rejects.toThrow(VideoScriptError);
    expect(revalidate).toHaveBeenCalledTimes(1);
  });

  it("creates a video with a code and status script for a published post", async () => {
    const llm = fakeVideoLlm();
    const detail = await runGenerateVideoScript({ db, llm, now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });

    const video = await videoOf(fryerId);
    expect(video).toBeDefined();
    expect(detail).toEqual({ videoId: video!.id, scenes: 7 });
    expect(video!.code).toMatch(CODE_RE);
    expect(video).toMatchObject({ status: "script", llmModel: "fake-video-llm", error: null });
    expect(VideoScriptSchema.safeParse(video!.scriptJson).success).toBe(true);
    expect(llm.calls).toHaveLength(1);

    const productIds = await productIdsOfPost(db, fryerId);
    const scenes = VideoScriptSchema.parse(video!.scriptJson).scenes;
    expect(scenes.filter((s) => s.kind === "product").map((s) => s.productId)).toEqual(productIds);
  });

  it("re-running keeps the same video and code", async () => {
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    const first = await videoOf(fryerId);
    const detail = await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => LATER, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    const second = await videoOf(fryerId);
    expect(detail.videoId).toBe(first!.id);
    expect(second!.code).toBe(first!.code);
    expect(second!.updatedAt.getTime()).toBe(LATER.getTime());
    expect(await db.select().from(schema.videos)).toHaveLength(1);
  });

  it("refuses a post that is not published, without calling the LLM", async () => {
    const llm = fakeVideoLlm();
    const inReview = (await postBySlug(db, "winter-camping-guide")).id;
    await expect(runGenerateVideoScript({ db, llm, now: () => NOW, scriptMode: "llm" }, { postId: inReview, style: "classic" })).rejects.toThrow(/발행/);
    await expect(runGenerateVideoScript({ db, llm, now: () => NOW, scriptMode: "llm" }, { postId: 999_999, style: "classic" })).rejects.toThrow(/발행/);
    expect(llm.calls).toHaveLength(0);
    expect(await db.select().from(schema.videos)).toEqual([]);
  });

  it("marks an existing video failed and rethrows when the LLM output fails validation", async () => {
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    const before = await videoOf(fryerId);

    const err = await runGenerateVideoScript({ db, llm: fakeVideoLlm(missingProduct), now: () => LATER, scriptMode: "llm" }, { postId: fryerId, style: "classic" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(VideoScriptError);

    const after = await videoOf(fryerId);
    expect(after).toMatchObject({ status: "failed", code: before!.code });
    expect(after!.error).toBeTruthy();
    expect(after!.scriptJson).toEqual(before!.scriptJson); // the bad output is not stored
  });

  it("marks an existing video failed when the LLM call itself fails", async () => {
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    const broken: LlmClient = { model: "broken", complete: vi.fn(async () => Promise.reject(new Error("LLM down"))) };
    await expect(runGenerateVideoScript({ db, llm: broken, now: () => LATER, scriptMode: "llm" }, { postId: fryerId, style: "classic" })).rejects.toThrow("LLM down");
    expect(await videoOf(fryerId)).toMatchObject({ status: "failed", error: expect.stringContaining("LLM down") });
  });

  it("creates no video when the first generation fails", async () => {
    await expect(
      runGenerateVideoScript({ db, llm: fakeVideoLlm(missingProduct), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" }),
    ).rejects.toBeInstanceOf(VideoScriptError);
    expect(await db.select().from(schema.videos)).toEqual([]);
  });

  it("can regenerate a failed video", async () => {
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(missingProduct), now: () => NOW, scriptMode: "llm" }, { postId: fryerId, style: "classic" }).catch(() => {});
    await runGenerateVideoScript({ db, llm: fakeVideoLlm(), now: () => LATER, scriptMode: "llm" }, { postId: fryerId, style: "classic" });
    expect(await videoOf(fryerId)).toMatchObject({ status: "script", error: null });
  });
});

describe("createMockLlm for video scripts (LLM_MOCK)", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createSeededDb();
  });

  function textOf(script: { hook: string; scenes: { narration: string; caption: string }[] }) {
    return [script.hook, ...script.scenes.flatMap((s) => [s.narration, s.caption])].join("\n");
  }

  it("returns a script that passes validateVideoScript for the seeded published post", async () => {
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    const input = await loadVideoScriptInput(db, postId);
    expect(input).not.toBeNull();

    const raw = await createMockLlm().complete({ system: "", user: buildVideoScriptUserMessage(input!), schema: VideoScriptSchema });
    const script = validateVideoScript(raw, input!);
    expect(script.scenes.length).toBeGreaterThanOrEqual(5);
    expect(script.scenes.length).toBeLessThanOrEqual(7);
    expect(textOf(script)).not.toMatch(/\d/);
  });

  it("pads a single-product post to at least 5 scenes", async () => {
    const input: VideoScriptInput = {
      post: { id: 1, title: "제습기 고르는 법", summary: "요약", criteria: [] },
      products: [{ productId: 26, name: "제습기 10L", isRocket: false }],
      references: [],
    };
    const raw = await createMockLlm().complete({ system: "", user: buildVideoScriptUserMessage(input), schema: VideoScriptSchema });
    const script = validateVideoScript(raw, input);
    expect(script.scenes.length).toBeGreaterThanOrEqual(5);
    expect(textOf(script)).not.toMatch(/\d/);
  });

  it("drives the whole job end to end", async () => {
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    const detail = await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, scriptMode: "llm" }, { postId, style: "classic" });
    expect(detail.scenes).toBeGreaterThanOrEqual(5);
    const [video] = await db.select().from(schema.videos).where(eq(schema.videos.postId, postId));
    expect(video).toMatchObject({ status: "script", llmModel: "mock-llm" });
  });
});

describe("ad-style scripts (2026-12-29)", () => {
  let db: TestDb;
  let postId: number;
  let photos: Awaited<ReturnType<typeof withProductPhotos>>;
  beforeEach(async () => {
    db = await createSeededDb();
    postId = (await postBySlug(db, "air-fryer-guide")).id;
    photos = await withProductPhotos(db, postId);
  });
  const video = async () => (await db.select().from(schema.videos).where(eq(schema.videos.postId, postId)))[0]!;

  it("is the default: Claude writes a script with a shot list, and the look is stored", async () => {
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId });
    const v = await video();
    expect(v).toMatchObject({ style: "ad_a", llmModel: "mock-llm", hookType: "llm" });
    const script = VideoScriptSchema.parse(v.scriptJson);
    expect(script.scenes.map((s) => s.kind)).toEqual(["intro", "compare", "compare", "compare", "compare", "product", "summary"]);
    expect(script.ad?.frames).toHaveLength(7);
  });

  it("follows the saved setting, and a choice for one video wins over it", async () => {
    await setVideoStyleSetting(db, "ad_b");
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId });
    expect((await video()).style).toBe("ad_b");
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => LATER, fetch: photos }, { postId, style: "ad_a" });
    expect((await video()).style).toBe("ad_a");
  });

  it("falls back to the free classic script and tells the operator when the ad script fails", async () => {
    const notify = vi.fn(async () => {});
    const llm: LlmClient = { model: "broken", complete: vi.fn(async () => Promise.reject(new Error("LLM down"))) };
    const detail = await runGenerateVideoScript({ db, llm, now: () => NOW, notify, fetch: photos }, { postId });
    expect(detail).toMatchObject({ adFallback: 1 });
    expect(await video()).toMatchObject({ style: "classic", llmModel: "guide-assembly", status: "script" });
    expect(notify).toHaveBeenCalledWith("광고형 대본 실패", expect.stringContaining("LLM down"));
  });

  it("is about one product, never one whose photo was blinded", async () => {
    const [first, second] = await productIdsOfPost(db, postId);
    await db.update(schema.products).set({ videoImageOptOut: true }).where(eq(schema.products.id, first!));
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId });
    const used = VideoScriptSchema.parse((await video()).scriptJson).scenes.flatMap((s) => (s.kind === "product" ? [s.productId] : []));
    expect(used).toEqual([second]);
  });

  it("without a usable photo it makes the classic video, before any LLM call", async () => {
    const notify = vi.fn(async () => {});
    const llm: LlmClient = { model: "unused", complete: vi.fn() };
    await runGenerateVideoScript({ db, llm, now: () => NOW, notify, fetch: async () => new Response("", { status: 404 }) }, { postId });
    expect(await video()).toMatchObject({ style: "classic", status: "script" });
    expect(llm.complete).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("광고형 대본 실패", expect.stringContaining("상품 사진"));
  });

  it("switches a video between plan A and B, but not a classic script to an ad", async () => {
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId });
    const { id } = await video();
    await setVideoStyle(db, { videoId: id, style: "ad_b", now: LATER });
    expect((await video()).style).toBe("ad_b");
    await runGenerateVideoScript({ db, llm: createMockLlm(), now: () => NOW, fetch: photos }, { postId, style: "classic" });
    await expect(setVideoStyle(db, { videoId: id, style: "ad_a", now: LATER })).rejects.toThrow(/장면 지시/);
  });
});

describe("videoScriptMode", () => {
  it("stays free unless VIDEO_SCRIPT_MODE is exactly llm", () => {
    expect(videoScriptMode({})).toBe("assemble");
    expect(videoScriptMode({ VIDEO_SCRIPT_MODE: "" })).toBe("assemble");
    expect(videoScriptMode({ VIDEO_SCRIPT_MODE: "LLM" })).toBe("assemble");
    expect(videoScriptMode({ VIDEO_SCRIPT_MODE: "llm" })).toBe("llm");
  });
});
