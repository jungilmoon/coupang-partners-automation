import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seed } from "../../db/src/seed";
import { allChecksPassed, runChecks } from "./checks";
import {
  createPromptVersion,
  getActivePrompt,
  loadDraftInput,
  loadExistingPostTexts,
  saveDraft,
} from "./db";
import type { GuideDraft } from "./draft-schema";
import { generateDraft } from "./generate-draft";
import type { LlmClient } from "./llm";
import type { DraftInput } from "./types";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

// 2026-11-26T16:00:00Z is 2026-11-27 01:00 in Asia/Seoul.
const AIR_FRYER_TOPIC_ID = 1;
// Seed price basis date is 2026-11-25; checks run against a fixed clock two days later.
const CHECK_NOW = new Date("2026-11-27T03:00:00Z");

function draftFor(input: DraftInput, order: number[] = input.products.map((p) => p.productId)): GuideDraft {
  return {
    title: "에어프라이어, 이것만 보고 고르세요",
    summary: "바스켓 크기와 세척 편의성, 소음을 기준으로 주방 소형가전을 정리했습니다.",
    criteria: [
      { name: "바스켓 크기", description: "가족 수에 맞는 용량인지 먼저 확인하세요." },
      { name: "세척 편의성", description: "코팅과 분리 구조가 관리 시간을 좌우합니다." },
    ],
    products: order.map((productId) => ({
      productId,
      pros: [`제품 ${input.products.find((p) => p.productId === productId)!.name}의 장점: 조작이 직관적입니다.`],
      cons: ["수납 공간을 미리 확인해야 합니다."],
      bestFor: "요리를 자주 하는 가정",
    })),
    comparison: {
      columns: ["세척 편의성"],
      rows: order.map((productId) => ({ productId, cells: ["보통"] })),
    },
    faq: [{ q: "가격은 언제 기준인가요?", a: "가격 옆에 표시된 기준일의 값입니다." }],
  };
}

describe("content db", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db); // truncates and restarts identities, so ids are stable per test
  });

  describe("getActivePrompt", () => {
    it("returns the active seed prompt for a post type", async () => {
      const p = await getActivePrompt(db, "guide");
      expect(p.version).toBe(1);
      const [row] = await db
        .select()
        .from(schema.prompts)
        .where(and(eq(schema.prompts.postType, "guide"), eq(schema.prompts.isActive, true)));
      expect(p).toEqual({ id: row!.id, version: row!.version, body: row!.body });
    });

    it("throws when there is no active prompt", async () => {
      await db.update(schema.prompts).set({ isActive: false }).where(eq(schema.prompts.postType, "guide"));
      await expect(getActivePrompt(db, "guide")).rejects.toThrow();
    });
  });

  describe("createPromptVersion", () => {
    it("creates version max+1 and makes it the only active prompt of that type", async () => {
      expect(await createPromptVersion(db, "guide", "새 가이드 프롬프트")).toEqual({ version: 2 });
      expect(await createPromptVersion(db, "guide", "더 새 가이드 프롬프트")).toEqual({ version: 3 });

      const active = await getActivePrompt(db, "guide");
      expect(active).toMatchObject({ version: 3, body: "더 새 가이드 프롬프트" });

      const activeRows = await db
        .select()
        .from(schema.prompts)
        .where(and(eq(schema.prompts.postType, "guide"), eq(schema.prompts.isActive, true)));
      expect(activeRows).toHaveLength(1);

      const all = await db.select().from(schema.prompts).where(eq(schema.prompts.postType, "guide"));
      expect(all.map((r) => r.version).sort()).toEqual([1, 2, 3]); // old versions are kept
    });

    it("does not touch other post types", async () => {
      await createPromptVersion(db, "guide", "새 가이드 프롬프트");
      expect(await getActivePrompt(db, "review")).toMatchObject({ version: 1 });
      expect(await getActivePrompt(db, "deal")).toMatchObject({ version: 1 });
      expect(await createPromptVersion(db, "review", "새 리뷰 프롬프트")).toEqual({ version: 2 });
    });
  });

  describe("loadDraftInput", () => {
    it("loads the topic and the first 5 available products of its category with DB prices and links", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);

      expect(input.topic).toEqual({ id: 1, title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryId: 1 });
      expect(input.products).toHaveLength(5);

      const rows = await db
        .select()
        .from(schema.products)
        .where(eq(schema.products.categoryId, 1))
        .orderBy(asc(schema.products.id))
        .limit(5);
      const links = await db.select().from(schema.links);
      expect(input.products).toEqual(
        rows.map((p) => ({
          productId: p.id,
          name: p.name,
          price: p.price,
          isRocket: p.isRocket,
          triedByMe: p.triedByMe,
          linkId: links.find((l) => l.productId === p.id)!.id,
        })),
      );
      expect(input.products[0]).toMatchObject({ productId: 1, name: "에어프라이어 5L", price: 15000, triedByMe: true });
    });

    it("uses the Asia/Seoul date of the oldest price check as the price basis date", async () => {
      expect((await loadDraftInput(db, AIR_FRYER_TOPIC_ID)).priceBasisDate).toBe("2026-11-25");
      // 2026-11-23T15:30Z is 2026-11-24 00:30 in Seoul.
      await db
        .update(schema.products)
        .set({ lastCheckedAt: new Date("2026-11-23T15:30:00Z") })
        .where(eq(schema.products.id, 2));
      expect((await loadDraftInput(db, AIR_FRYER_TOPIC_ID)).priceBasisDate).toBe("2026-11-24");
    });

    it("skips products whose price was never checked", async () => {
      await db.update(schema.products).set({ lastCheckedAt: null }).where(eq(schema.products.id, 1));
      const ids = (await loadDraftInput(db, AIR_FRYER_TOPIC_ID)).products.map((p) => p.productId);
      expect(ids).not.toContain(1);
    });

    it("respects the limit option", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID, { limit: 2 });
      expect(input.products.map((p) => p.productId)).toEqual([1, 2]);
    });

    it("skips unavailable (sold out) products", async () => {
      await db.update(schema.products).set({ isAvailable: false }).where(eq(schema.products.id, 2));
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      expect(input.products.map((p) => p.productId)).toEqual([1, 3, 4, 5, 6]);
    });

    it("only uses products from the topic's category", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID, { limit: 100 });
      const ids = input.products.map((p) => p.productId);
      expect(ids).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("uses the latest link of each product", async () => {
      const [newer] = await db
        .insert(schema.links)
        .values({
          productId: 1,
          deeplinkUrl: "https://mock-deeplink.invalid/newer",
          subId: "mock",
          createdAt: new Date(Date.now() + 60_000), // newer than every seed link
        })
        .returning();
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      expect(input.products[0]!.linkId).toBe(newer!.id);
    });

    it("sets linkId to null when a product has no link", async () => {
      // Product 6 is not attached to any seed post, so its link can be removed.
      await db.delete(schema.links).where(eq(schema.links.productId, 6));
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID, { limit: 6 });
      expect(input.products.find((p) => p.productId === 6)!.linkId).toBeNull();
    });

    it("throws for an unknown topic", async () => {
      await expect(loadDraftInput(db, 999)).rejects.toThrow();
    });
  });

  describe("loadExistingPostTexts", () => {
    it("returns title plus body text for every post", async () => {
      const texts = await loadExistingPostTexts(db);
      expect(texts).toHaveLength(3);
      const first = texts.find((t) => t.postId === 1)!;
      expect(first.text).toContain("에어프라이어 고르는 법과 추천 5선");
      expect(first.text).toContain("바스켓 크기");
      expect(first.text).toContain("세척 편의");
      expect(first.text).toContain("냄새가 나는데 정상인가요?");
    });

    it("can exclude one post", async () => {
      const texts = await loadExistingPostTexts(db, { excludePostId: 1 });
      expect(texts.map((t) => t.postId).sort()).toEqual([2, 3]);
    });
  });

  describe("saveDraft", () => {
    it("inserts a guide post in draft status with model, prompt version and price basis date", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      const draft = draftFor(input);
      const { postId } = await saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug: "air-fryer-guide-2" });

      const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId));
      expect(post).toMatchObject({
        type: "guide",
        status: "draft",
        slug: "air-fryer-guide-2",
        title: draft.title,
        priceBasisDate: "2026-11-25",
        llmModel: "fake-model",
        promptVersion: 1,
        topicId: 1,
        categoryId: 1,
        scheduledAt: null,
        publishedAt: null,
      });
      expect(post!.bodyJson).toEqual(draft);
    });

    it("inserts post_products with rank in draft order, pros, cons and the input link", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      const order = [3, 1, 5, 2, 4];
      const draft = draftFor(input, order);
      const { postId } = await saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug: "air-fryer-guide-2" });

      const rows = await db
        .select()
        .from(schema.postProducts)
        .where(eq(schema.postProducts.postId, postId))
        .orderBy(asc(schema.postProducts.rank));
      expect(rows.map((r) => [r.rank, r.productId])).toEqual(order.map((id, i) => [i + 1, id]));
      for (const r of rows) {
        const dp = draft.products.find((p) => p.productId === r.productId)!;
        const ip = input.products.find((p) => p.productId === r.productId)!;
        expect(r.pros).toEqual(dp.pros);
        expect(r.cons).toEqual(dp.cons);
        expect(r.linkId).toBe(ip.linkId);
      }
    });

    it("rejects a duplicate slug", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      await expect(
        saveDraft(db, { draft: draftFor(input), input, model: "m", promptVersion: 1, slug: "air-fryer-guide" }),
      ).rejects.toThrow();
    });

    it("makes the saved draft visible to the similarity source", async () => {
      const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
      const draft = draftFor(input);
      const { postId } = await saveDraft(db, { draft, input, model: "m", promptVersion: 1, slug: "air-fryer-guide-2" });
      const texts = await loadExistingPostTexts(db);
      expect(texts).toHaveLength(4);
      expect(texts.find((t) => t.postId === postId)!.text).toContain(draft.summary);
    });
  });

  // 4단계 완료 기준: 시드 상품으로 초안 1개를 만들고, 점검이 일부러 넣은 오류(틀린 가격)를 잡아낸다.
  it("ACCEPTANCE: builds a draft from seed products with a fake LLM, passes checks, saves it, and catches a wrong price", async () => {
    const prompt = await getActivePrompt(db, "guide");
    const input = await loadDraftInput(db, AIR_FRYER_TOPIC_ID);
    const first = input.products[0]!; // 에어프라이어 5L, 15,000원 in the seed

    const output = draftFor(input);
    output.products[0]!.pros.push(`${first.price.toLocaleString("en-US")}원이면 입문용으로 적당합니다.`);
    const complete = vi.fn(async () => output);
    const llm: LlmClient = { model: "fake-model", complete };

    const { draft, model, promptVersion } = await generateDraft({ llm, prompt, input });
    expect(complete).toHaveBeenCalledTimes(1);

    const existingPosts = await loadExistingPostTexts(db);
    const results = runChecks({ draft, input, existingPosts, now: CHECK_NOW });
    expect(results.filter((r) => !r.passed)).toEqual([]);
    expect(allChecksPassed(results)).toBe(true);

    const { postId } = await saveDraft(db, { draft, input, model, promptVersion, slug: "air-fryer-guide-v2" });
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId));
    expect(post).toMatchObject({ status: "draft", llmModel: "fake-model", promptVersion: 1 });

    const broken: GuideDraft = {
      ...draft,
      products: draft.products.map((p, i) => (i === 0 ? { ...p, pros: [...p.pros, "지금 12,000원에 살 수 있습니다."] } : p)),
    };
    const bad = runChecks({ draft: broken, input, existingPosts, now: CHECK_NOW });
    const numbers = bad.find((r) => r.id === "numbers")!;
    expect(numbers.passed).toBe(false);
    expect(numbers.issues.some((s) => s.includes("12,000원"))).toBe(true);
    expect(allChecksPassed(bad)).toBe(false);
  });
});
