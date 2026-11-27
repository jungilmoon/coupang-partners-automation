// 08:00 KST topic suggestions: season calendar + category best sellers, at most 5 a day.
import { schema } from "@repo/db";
import { asc, eq, gt, max } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, apiUsageCount, categoryIdBySlug, createSeededDb, makeDeps, type TestDb } from "../test-helpers";
import { runTopicSuggest } from "./index";

const DAY = 24 * 3_600_000;

// The seed's topic count changes between steps (step 8 adds one pending topic per category),
// so "new" means: id above the highest seed topic id of that DB.
const seedTopicMax = new WeakMap<TestDb, number>();
async function seededDb(): Promise<TestDb> {
  const db = await createSeededDb();
  const [row] = await db.select({ m: max(schema.topics.id) }).from(schema.topics);
  seedTopicMax.set(db, row?.m ?? 0);
  return db;
}
const seedCount = (db: TestDb) => seedTopicMax.get(db)!;

async function newTopics(db: TestDb, afterId = seedCount(db)) {
  return db.select().from(schema.topics).where(gt(schema.topics.id, afterId)).orderBy(asc(schema.topics.id));
}

const norm = (k: string) => k.trim().toLowerCase();

describe("runTopicSuggest", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  it("creates up to 5 pending topics from the season calendar and category best sellers", async () => {
    const detail = await runTopicSuggest(makeDeps(db));
    const created = await newTopics(db);
    expect(detail.created).toBe(created.length);
    expect(created.length).toBeGreaterThan(0);
    expect(created.length).toBeLessThanOrEqual(5);
    for (const t of created) {
      expect(t.status).toBe("pending");
      expect(["season", "best"]).toContain(t.source);
      expect(t.keyword.trim().length).toBeGreaterThan(0);
      expect(t.title.trim().length).toBeGreaterThan(0);
      expect(t.title).toContain(t.keyword);
      expect(t.score).toBeGreaterThanOrEqual(0);
      expect(t.score).toBeLessThanOrEqual(1);
    }
  });

  it("gives best-seller topics the category they came from", async () => {
    await runTopicSuggest(makeDeps(db));
    const categoryIds = new Set((await db.select().from(schema.categories)).map((c) => c.id));
    for (const t of (await newTopics(db)).filter((x) => x.source === "best")) {
      expect(t.categoryId).not.toBeNull();
      expect(categoryIds.has(t.categoryId!)).toBe(true);
    }
  });

  it("never creates more than max topics", async () => {
    const detail = await runTopicSuggest(makeDeps(db), { max: 2 });
    expect(detail.created).toBeLessThanOrEqual(2);
    expect((await newTopics(db)).length).toBe(detail.created);
  });

  it("calls bestcategories at most once per category with a Coupang category id", async () => {
    await runTopicSuggest(makeDeps(db));
    expect(await apiUsageCount(db, { endpoint: "bestcategories" })).toBeLessThanOrEqual(5);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(0);
  });

  it("still suggests season topics when no category has a Coupang category id (and calls nothing)", async () => {
    await db.update(schema.categories).set({ coupangCategoryId: null });
    const detail = await runTopicSuggest(makeDeps(db));
    expect(detail.created).toBeGreaterThan(0);
    expect((await newTopics(db)).every((t) => t.source === "season")).toBe(true);
    expect(await apiUsageCount(db, { endpoint: "bestcategories" })).toBe(0);
  });

  it("never duplicates a keyword (case-insensitive), also against seed topics and across runs", async () => {
    await runTopicSuggest(makeDeps(db));
    const second = await runTopicSuggest(makeDeps(db));
    expect(second.created).toBeLessThanOrEqual(5);
    const all = await db.select().from(schema.topics);
    const keys = all.map((t) => norm(t.keyword));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("skips keywords used by any topic created in the last 30 days, whatever its status", async () => {
    await runTopicSuggest(makeDeps(db));
    const firstKeywords = (await newTopics(db)).map((t) => t.keyword);
    expect(firstKeywords.length).toBeGreaterThan(0);

    const fresh = await seededDb();
    await fresh.insert(schema.topics).values(
      firstKeywords.map((k) => ({
        title: `${k.toUpperCase()} 지난 주제`,
        keyword: k.toUpperCase(),
        source: "manual" as const,
        status: "rejected" as const,
        createdAt: new Date(NOW.getTime() - 10 * DAY),
      })),
    );
    const blockedFrom = seedCount(fresh) + firstKeywords.length;
    await runTopicSuggest(makeDeps(fresh));
    const again = (await newTopics(fresh, blockedFrom)).map((t) => norm(t.keyword));
    for (const k of firstKeywords) expect(again).not.toContain(norm(k));
  });

  it("allows a keyword again once its last topic is older than 30 days", async () => {
    await runTopicSuggest(makeDeps(db));
    const firstKeywords = (await newTopics(db)).map((t) => t.keyword);

    const fresh = await seededDb();
    await fresh.insert(schema.topics).values(
      firstKeywords.map((k) => ({
        title: `${k} 오래된 주제`,
        keyword: k,
        source: "manual" as const,
        status: "rejected" as const,
        createdAt: new Date(NOW.getTime() - 40 * DAY),
      })),
    );
    await runTopicSuggest(makeDeps(fresh));
    const again = (await newTopics(fresh, seedCount(fresh) + firstKeywords.length)).map((t) => t.keyword);
    expect(again.sort()).toEqual([...firstKeywords].sort());
  });
});

describe("runTopicSuggest: base score and category performance (step 8)", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
    // Start from no performance history; each test adds what it needs.
    await db.delete(schema.clicks);
    await db.delete(schema.reportOrders);
    await db.delete(schema.reportDaily);
  });

  async function insertPending(keyword: string, categorySlug: string, base: number) {
    const [row] = await db
      .insert(schema.topics)
      .values({
        title: `${keyword} 고르는 법`,
        keyword,
        categoryId: await categoryIdBySlug(db, categorySlug),
        source: "manual",
        status: "pending",
        score: base,
        baseScore: base,
        createdAt: new Date(NOW.getTime() - 40 * DAY),
      })
      .returning({ id: schema.topics.id });
    return row!.id;
  }

  async function topic(id: number) {
    const [t] = await db.select().from(schema.topics).where(eq(schema.topics.id, id));
    return t!;
  }

  /** One kitchen click on the published air-fryer-guide and a matching order, 2 days before NOW (KST). */
  async function kitchenPerformance() {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const [product] = await db.select().from(schema.products).where(eq(schema.products.coupangProductId, "mock-kitchen-1"));
    const [link] = await db.select().from(schema.links).where(eq(schema.links.productId, product!.id));
    const at = new Date(NOW.getTime() - 2 * DAY);
    await db.insert(schema.clicks).values([
      { linkId: link!.id, postId: post!.id, referrer: null, clickedAt: at },
      { linkId: link!.id, postId: post!.id, referrer: null, clickedAt: at },
    ]);
    const kstDate = new Date(at.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
    await db.insert(schema.reportOrders).values({
      date: kstDate,
      subId: "mock",
      coupangProductId: "mock-kitchen-1",
      productName: "에어프라이어 5L",
      quantity: 1,
      gmv: 39900,
      commission: 1197,
    });
  }

  it("stores the suggestion score as base_score; with no performance data score equals it", async () => {
    await runTopicSuggest(makeDeps(db));
    const created = await newTopics(db);
    expect(created.length).toBeGreaterThan(0);
    for (const t of created) {
      expect(t.baseScore).toBeGreaterThan(0);
      expect(t.score).toBeCloseTo(t.baseScore, 4);
      expect(t.scoreReason ?? "").toContain("성과 데이터 없음");
    }
  });

  it("rescores pending topics: the performing category's topic gets a bonus, others do not", async () => {
    const kitchen = await insertPending("테스트 주방 키워드", "kitchen", 0.5);
    const living = await insertPending("테스트 생활 키워드", "living", 0.5);
    await kitchenPerformance();

    await runTopicSuggest(makeDeps(db));

    const k = await topic(kitchen);
    const l = await topic(living);
    expect(k.baseScore).toBeCloseTo(0.5, 4);
    expect(k.score).toBeGreaterThan(k.baseScore);
    expect(k.score).toBeCloseTo(0.8, 4);
    expect(k.scoreReason ?? "").toContain("카테고리 성과");
    expect(k.scoreReason ?? "").toContain("+0.30");
    expect(l.score).toBeCloseTo(0.5, 4);
    expect(k.score).toBeGreaterThan(l.score);
  });

  it("applies the bonus to topics it just created in the performing category", async () => {
    await kitchenPerformance();
    await runTopicSuggest(makeDeps(db));
    const kitchenId = await categoryIdBySlug(db, "kitchen");
    for (const t of (await newTopics(db)).filter((x) => x.categoryId === kitchenId)) {
      expect(t.score).toBeCloseTo(Math.min(1, t.baseScore + 0.3), 4);
      expect(t.scoreReason ?? "").toContain("카테고리 성과");
    }
  });

  it("never touches approved, held or rejected topics", async () => {
    await kitchenPerformance();
    const before = await db.select().from(schema.topics).where(gt(schema.topics.id, 0));
    const nonPending = before.filter((t) => t.status !== "pending");
    await runTopicSuggest(makeDeps(db));
    for (const t of nonPending) expect(await topic(t.id)).toEqual(t);
  });
});
