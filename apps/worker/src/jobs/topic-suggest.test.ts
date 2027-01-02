// 08:00 KST topic suggestions: season calendar + category best sellers, at most 5 a day.
import type { CoupangClient, CoupangProduct } from "@repo/coupang";
import { schema, updateSettings } from "@repo/db";
import { and, asc, desc, eq, gt, gte, isNotNull, max } from "drizzle-orm";
import { CoupangApiError, RateLimitDeferredError } from "@repo/coupang";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, apiUsageCount, categoryIdBySlug, createSeededDb, makeDeps, type TestDb } from "../test-helpers";
import { runTopicSuggest } from "./index";
import { addTopicKeyword, listTopicKeywords, setTopicKeywordEnabled } from "@repo/content";
import { EVERGREEN_TOPICS, SEASON_KEYWORDS, ensureDefaultTopicKeywords } from "./topic-suggest";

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
      expect(["season", "best", "evergreen"]).toContain(t.source);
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
    expect((await newTopics(db)).every((t) => t.source === "season" || t.source === "evergreen")).toBe(true);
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

// 2026-12-21: cheap everyday idea products for the season, enough of them for three a day.
describe("runTopicSuggest: season idea products", () => {
  it("lists 15 distinct keywords for every month", () => {
    for (let m = 1; m <= 12; m++) {
      const list = SEASON_KEYWORDS[m] ?? [];
      expect(list.length, `month ${m}`).toBeGreaterThanOrEqual(15);
      expect(new Set(list.map((k) => norm(k.keyword))).size, `month ${m}`).toBe(list.length);
    }
  });

  it("scores season topics by today's order, so later keywords stay above the auto-approval minimum", async () => {
    const db = await seededDb();
    await runTopicSuggest(makeDeps(db));
    const first = (await newTopics(db)).filter((t) => t.source === "season");
    expect(first.map((t) => t.baseScore)).toEqual([0.8, 0.78, 0.76, 0.74, 0.72].map((x) => expect.closeTo(x, 5)));
    // The next day the unused keywords start again from 0.8.
    const before = seedCount(db) + first.length;
    await runTopicSuggest(makeDeps(db));
    const second = (await newTopics(db, before)).filter((t) => t.source === "season");
    expect(second[0]!.baseScore).toBeCloseTo(0.8, 5);
    expect(second.every((t) => !first.some((f) => f.keyword === t.keyword))).toBe(true);
  });
});

describe("runTopicSuggest: categories by Coupang category id (step 9-4)", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  async function categoryIdByCoupangId(coupangId: string) {
    const [row] = await db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(eq(schema.categories.coupangCategoryId, coupangId));
    return row!.id;
  }

  async function seasonTopic(keyword: string, target = db) {
    const t = (await newTopics(target)).find((x) => x.source === "season" && x.keyword === keyword);
    expect(t, `season topic ${keyword}`).toBeDefined();
    return t!;
  }

  it("finds the season keyword's category by Coupang category id, whatever its slug", async () => {
    // An operator-made category: different slug, but linked to Coupang 1014 (생활용품).
    const livingId = await categoryIdBySlug(db, "living");
    await db.update(schema.categories).set({ slug: "home-living" }).where(eq(schema.categories.id, livingId));

    await runTopicSuggest(makeDeps(db), { max: 20 });

    expect((await seasonTopic("발 워머")).categoryId).toBe(livingId);
  });

  it("maps November season keywords through their Coupang category id", async () => {
    // Rename every slug so only the Coupang id can match.
    for (const c of await db.select().from(schema.categories)) {
      await db.update(schema.categories).set({ slug: `ops-${c.slug}` }).where(eq(schema.categories.id, c.id));
    }
    await runTopicSuggest(makeDeps(db), { max: 20 });

    expect((await seasonTopic("발 워머")).categoryId).toBe(await categoryIdByCoupangId("1014"));
    expect((await seasonTopic("핫팩")).categoryId).toBe(await categoryIdByCoupangId("1017"));
    expect((await seasonTopic("김장 매트")).categoryId).toBe(await categoryIdByCoupangId("1013"));
    expect((await seasonTopic("아기 보습크림")).categoryId).toBe(await categoryIdByCoupangId("1011"));
  });

  it("falls back to the slug when no category has the keyword's Coupang id", async () => {
    await db.update(schema.categories).set({ coupangCategoryId: null });
    await runTopicSuggest(makeDeps(db), { max: 20 });

    // 충전식 손난로 has no Coupang id, only the slug "digital" (a seed category too).
    expect((await seasonTopic("충전식 손난로")).categoryId).toBe(await categoryIdBySlug(db, "digital"));
  });

  it("leaves the category empty when neither the Coupang id nor the slug matches", async () => {
    const livingId = await categoryIdBySlug(db, "living");
    await db
      .update(schema.categories)
      .set({ slug: "home-living", coupangCategoryId: null })
      .where(eq(schema.categories.id, livingId));
    await runTopicSuggest(makeDeps(db), { max: 20 });
    expect((await seasonTopic("발 워머")).categoryId).toBeNull();
  });
});

describe("runTopicSuggest: best-seller keywords are shortened (step 9-4)", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  const bestTopics = async (target: TestDb) => (await newTopics(target)).filter((t) => t.source === "best");

  it("uses the shortened product name as keyword and '<keyword> 고르는 법' as title", async () => {
    // Fixture: 에어프라이어 5L 79,000원, 전기포트 1.7L 29,900원, 무선 핸드블렌더 45,900원, 스테인리스
    // 냄비 3종 64,000원, 원두 그라인더 99,000원. Only products at or under 30,000원 become topics
    // (2026-12-21, cheap everyday products).
    await runTopicSuggest(makeDeps(db), { max: 40 });
    const best = await bestTopics(db);
    expect(best.map((t) => t.keyword)).toEqual(["전기포트"]);
    for (const t of best) {
      expect(t.title).toBe(`${t.keyword} 고르는 법`);
      expect(t.keyword).not.toMatch(/\d/);
      expect(t.keyword.length).toBeLessThanOrEqual(30);
    }
  });

  it("dedupes on the shortened keyword (no '에어프라이어 5L' next to the seed's 에어프라이어)", async () => {
    await runTopicSuggest(makeDeps(db), { max: 20 });
    const keys = (await db.select().from(schema.topics)).map((t) => norm(t.keyword));
    expect(keys.filter((k) => k === "에어프라이어")).toHaveLength(1);
    expect(keys).not.toContain("에어프라이어 5l");
    expect(keys).not.toContain("전기포트 1.7l");
  });

  it("skips best sellers whose shortened keyword is empty or shorter than 2 characters", async () => {
    // Only one category is linked, so bestCategories runs once.
    const kitchenId = await categoryIdBySlug(db, "kitchen");
    await db.update(schema.categories).set({ coupangCategoryId: null });
    await db.update(schema.categories).set({ coupangCategoryId: "1013" }).where(eq(schema.categories.id, kitchenId));

    const product = (productId: number, productName: string): CoupangProduct => ({
      productId,
      productName,
      productPrice: 10000,
      productImage: `https://mock-image.invalid/${productId}.jpg`,
      productUrl: `https://mock-deeplink.invalid/p/${productId}`,
      isRocket: true,
    });
    const calls: number[] = [];
    const deps = makeDeps(db);
    const coupang = {
      bestCategories: async (categoryId: number) => {
        calls.push(categoryId);
        return [
          product(1, "1+1 특가 4.5L"), // -> ""
          product(2, "[정품] 컵 500ml"), // -> "컵" (1 char)
          product(3, "신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 대용량 4.5L 저소음"),
        ];
      },
    } as unknown as CoupangClient;

    await runTopicSuggest({ ...deps, coupang }, { max: 20 });

    expect(calls).toEqual([1013]);
    const best = await bestTopics(db);
    expect(best.map((t) => t.keyword)).toEqual(["델리팬 글라스팟 유리 에어프라이어"]);
    expect(best[0]!.title).toBe("델리팬 글라스팟 유리 에어프라이어 고르는 법");
    expect(best[0]!.categoryId).toBe(kitchenId);
    for (const t of await newTopics(db)) {
      expect(t.keyword.trim().length).toBeGreaterThanOrEqual(2);
      expect(t.keyword).not.toBe("컵");
    }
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

// Step 9-9: optional auto-approval of the best pending topics (drafts are still approved by a person).
describe("runTopicSuggest: topic auto-approval", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  async function setAuto(daily: number, minPct = 70) {
    await updateSettings(db, { topicAutoApproveDaily: daily, topicAutoApproveMinScorePct: minPct });
  }

  const autoApproved = async () =>
    db.select().from(schema.topics).where(isNotNull(schema.topics.autoApprovedAt)).orderBy(desc(schema.topics.score));

  it("is off by default: nothing is approved", async () => {
    const detail = await runTopicSuggest(makeDeps(db));
    expect(detail.autoApproved ?? 0).toBe(0);
    expect(await autoApproved()).toEqual([]);
  });

  it("approves the highest-scoring pending topics that have a category and reach the minimum score", async () => {
    await setAuto(2, 70);
    const detail = await runTopicSuggest(makeDeps(db));
    const approved = await autoApproved();
    expect(detail.autoApproved).toBe(approved.length);
    expect(approved.length).toBeLessThanOrEqual(2);
    expect(approved.length).toBeGreaterThan(0);
    for (const t of approved) {
      expect(t.status).toBe("approved");
      expect(t.categoryId).not.toBeNull();
      expect(t.score).toBeGreaterThanOrEqual(0.7);
      expect(t.autoApprovedAt?.toISOString()).toBe(NOW.toISOString());
    }
    // No eligible pending topic scores higher than the lowest one approved.
    const lowest = Math.min(...approved.map((t) => t.score));
    const leftover = await db
      .select()
      .from(schema.topics)
      .where(and(eq(schema.topics.status, "pending"), isNotNull(schema.topics.categoryId), gte(schema.topics.score, 0.7)));
    if (approved.length === 2) for (const t of leftover) expect(t.score).toBeLessThanOrEqual(lowest);
  });

  it("never approves a topic without a category or below the minimum score", async () => {
    await db.update(schema.topics).set({ categoryId: null }).where(eq(schema.topics.status, "pending"));
    await setAuto(3, 70);
    await runTopicSuggest(makeDeps(db));
    for (const t of await autoApproved()) {
      expect(t.categoryId).not.toBeNull();
      expect(t.score).toBeGreaterThanOrEqual(0.7);
    }
    // With a 100 % minimum only topics whose (rescored) score is exactly 1 may pass.
    const db2 = await seededDb();
    await updateSettings(db2, { topicAutoApproveDaily: 3, topicAutoApproveMinScorePct: 100 });
    await runTopicSuggest(makeDeps(db2));
    const approved2 = await db2.select().from(schema.topics).where(isNotNull(schema.topics.autoApprovedAt));
    for (const t of approved2) expect(t.score).toBeGreaterThanOrEqual(1);
  });

  it("counts the day's auto-approvals, so running again the same KST day does not exceed the limit", async () => {
    await setAuto(1, 50);
    await runTopicSuggest(makeDeps(db));
    expect(await autoApproved()).toHaveLength(1);
    const again = await runTopicSuggest(makeDeps(db));
    expect(again.autoApproved ?? 0).toBe(0);
    expect(await autoApproved()).toHaveLength(1);
  });

  it("allows new auto-approvals on the next KST day", async () => {
    await setAuto(1, 50);
    await runTopicSuggest(makeDeps(db));
    await runTopicSuggest(makeDeps(db, { now: new Date(NOW.getTime() + DAY) }));
    expect(await autoApproved()).toHaveLength(2);
  });

  // 2026-12-20: three auto-approvals a day all went to one category (baby wipes, four guides in
  // three days). Spread them out.
  it("approves at most one topic per category a day", async () => {
    await setAuto(3, 50);
    await runTopicSuggest(makeDeps(db));
    const cats = (await autoApproved()).map((t) => t.categoryId);
    expect(new Set(cats).size).toBe(cats.length);
  });

  // 2027-01-02: most categories had two recent guides, so only two topics were approved.
  it("fills the day's number from busy categories, the least busy first, one per category", async () => {
    const cats = (await db.select({ id: schema.categories.id }).from(schema.categories).orderBy(schema.categories.id)).slice(0, 4);
    const [quiet, two, three, four] = cats.map((c) => c.id) as [number, number, number, number];
    await db.update(schema.topics).set({ status: "held" });
    await db.update(schema.posts).set({ createdAt: new Date(NOW.getTime() - 30 * DAY) });
    const mk = (keyword: string, categoryId: number, baseScore: number, status: "pending" | "approved" = "pending") =>
      db.insert(schema.topics).values({ title: `${keyword} 고르는 법`, keyword, categoryId, source: "best", status, score: baseScore, baseScore, createdAt: NOW });
    for (const [cat, n] of [[two, 2], [three, 3], [four, 4]] as const) {
      for (let i = 0; i < n; i++) await mk(`채우기 대기 ${cat} ${i}`, cat, 0.9, "approved");
    }
    await mk("채우기 한산", quiet, 0.7);
    await mk("채우기 둘 가", two, 0.8);
    await mk("채우기 둘 나", two, 0.79);
    await mk("채우기 셋", three, 0.9);
    await mk("채우기 넷", four, 0.95);
    await mk("채우기 점수 미달", quiet, 0.3);
    await setAuto(3, 60);
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockResolvedValue([]);
    await runTopicSuggest(deps, { max: 0 });
    expect((await autoApproved()).map((t) => t.keyword).sort()).toEqual(["채우기 둘 가", "채우기 셋", "채우기 한산"].sort());
  });

  it("leaves a category with two recent posts or waiting topics alone while others can fill the day", async () => {
    const [cat] = await db.select({ id: schema.categories.id }).from(schema.categories).limit(1);
    const catId = cat!.id;
    // Only this category's pending topics are eligible, and they score highest.
    await db.update(schema.topics).set({ status: "held" }).where(eq(schema.topics.status, "pending"));
    const mk = (keyword: string, status: "pending" | "approved") =>
      db.insert(schema.topics).values({ title: `${keyword} 고르는 법`, keyword, categoryId: catId, source: "best", status, score: 0.9, baseScore: 0.9, createdAt: NOW });
    await mk("분산 테스트 하나", "pending");
    await mk("분산 테스트 둘", "pending");
    // Recent load: one post made 3 days ago + one approved topic without a post yet = 2.
    await db.update(schema.posts).set({ createdAt: new Date(NOW.getTime() - 30 * DAY) });
    await mk("분산 대기 주제", "approved");
    const [anyPost] = await db.select().from(schema.posts).limit(1);
    const rest: Partial<typeof anyPost> = { ...anyPost! };
    delete rest.id;
    await db.insert(schema.posts).values({ ...(rest as Omit<NonNullable<typeof anyPost>, "id">), slug: "spread-test-recent", categoryId: catId, topicId: null, status: "published", createdAt: new Date(NOW.getTime() - 3 * DAY) });
    // One a day: the topics just suggested in other categories are enough, though ours score higher.
    await setAuto(1, 50);
    await runTopicSuggest(makeDeps(db));
    const ours = (await autoApproved()).filter((t) => t.categoryId === catId);
    expect(ours).toEqual([]);
    expect(await autoApproved()).toHaveLength(1);

    // A week later the old post no longer counts: one approval (load 1 → still below 2).
    await db.update(schema.topics).set({ status: "rejected" }).where(eq(schema.topics.keyword, "분산 대기 주제"));
    await runTopicSuggest(makeDeps(db, { now: new Date(NOW.getTime() + 8 * DAY) }));
    const later = (await autoApproved()).filter((t) => t.categoryId === catId);
    expect(later).toHaveLength(1);
  });

  it("never touches held or rejected topics", async () => {
    await db.update(schema.topics).set({ status: "held", score: 0.99 }).where(eq(schema.topics.status, "pending"));
    const before = await db.select().from(schema.topics).where(eq(schema.topics.status, "held"));
    await setAuto(3, 50);
    await runTopicSuggest(makeDeps(db));
    const after = await db.select().from(schema.topics).where(eq(schema.topics.status, "held"));
    expect(after.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
  });
});

// 2026-12-14: on a day every season and best-seller keyword was already used, the job created 0
// topics and the pipeline stopped. It must always create at least one.
describe("runTopicSuggest: never creates zero topics", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  async function useKeywords(keywords: readonly string[], createdAt: Date) {
    if (keywords.length === 0) return;
    await db.insert(schema.topics).values(
      keywords.map((keyword) => ({ title: `${keyword} 고르는 법`, keyword, source: "manual" as const, status: "rejected" as const, score: 0, baseScore: 0, createdAt })),
    );
  }
  const seasonOfNow = () => SEASON_KEYWORDS[11]!.map((s) => s.keyword); // NOW is November

  it("fills the remaining slots from the evergreen list when season and best keywords are used", async () => {
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockResolvedValue([]);

    const before = await maxTopicId(db, NOW);
    const detail = await runTopicSuggest(deps);
    const created = await newTopics(db, before);
    expect(detail.created).toBe(5);
    expect(created.length).toBe(5);
    for (const t of created) {
      expect(t.source).toBe("evergreen");
      expect(t.status).toBe("pending");
      expect(t.title).toBe(`${t.keyword} 고르는 법`);
      expect(EVERGREEN_TOPICS.map((e) => e.keyword)).toContain(t.keyword);
    }
  });

  it("gives evergreen topics a category (by Coupang id, else slug)", async () => {
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockResolvedValue([]);
    const before = await maxTopicId(db, NOW);
    await runTopicSuggest(deps, { max: 30 });
    const evergreen = (await newTopics(db, before)).filter((t) => t.source === "evergreen");
    // The seed's five categories are all linked to a Coupang id; keywords of those ids get them.
    const linked = new Set(["1011", "1013", "1014", "1016", "1017"]);
    const byKeyword = new Map(EVERGREEN_TOPICS.map((e) => [e.keyword, e]));
    let checked = 0;
    for (const t of evergreen) {
      const entry = byKeyword.get(t.keyword)!;
      if (entry.coupang !== null && linked.has(String(entry.coupang))) {
        expect(t.categoryId, t.keyword).not.toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("varies the evergreen picks from day to day", async () => {
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const day1 = makeDeps(db);
    vi.spyOn(day1.coupang, "bestCategories").mockResolvedValue([]);
    const before = await maxTopicId(db, NOW);
    await runTopicSuggest(day1, { max: 1 });
    const [first] = await newTopics(db, before);

    const next = new Date(NOW.getTime() + DAY);
    const day2 = makeDeps(db, { now: next });
    vi.spyOn(day2.coupang, "bestCategories").mockResolvedValue([]);
    const before2 = await maxTopicId(db, next);
    await runTopicSuggest(day2, { max: 1 });
    const [second] = await newTopics(db, before2);
    expect(second!.keyword).not.toBe(first!.keyword);
    expect(byCategory(second!.keyword)).not.toBe(byCategory(first!.keyword));
  });

  it("still creates topics when the best-seller call fails", async () => {
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockRejectedValue(
      new CoupangApiError({ endpoint: "bestcategories", httpStatus: 500, rCode: "500", rMessage: "boom" }),
    );
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const detail = await runTopicSuggest(deps);
    expect(detail.created).toBe(5);
  });

  it("still creates topics when the best-seller call hits the rate limit (no deferral)", async () => {
    const deps = makeDeps(db);
    const spy = vi
      .spyOn(deps.coupang, "bestCategories")
      .mockRejectedValue(new RateLimitDeferredError(new Date(NOW.getTime() + 3_600_000)));
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const detail = await runTopicSuggest(deps);
    expect(detail.created).toBe(5);
    expect(spy).toHaveBeenCalledTimes(1); // stops calling once the limit is reached
  });

  it("stops calling best sellers after an HTTP 429 from Coupang, and still creates topics", async () => {
    const deps = makeDeps(db);
    const spy = vi
      .spyOn(deps.coupang, "bestCategories")
      .mockRejectedValue(new CoupangApiError({ endpoint: "bestcategories", httpStatus: 429, rCode: "unknown", rMessage: "Too Many Requests" }));
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const detail = await runTopicSuggest(deps);
    expect(detail.created).toBe(5);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("re-suggests the least recently used evergreen keyword when every keyword was used in 30 days", async () => {
    await useKeywords(seasonOfNow(), new Date(NOW.getTime() - DAY));
    const all = EVERGREEN_TOPICS.map((e) => e.keyword);
    const oldest = all[7]!;
    await useKeywords(all.filter((k) => k !== oldest), new Date(NOW.getTime() - 2 * DAY));
    await useKeywords([oldest], new Date(NOW.getTime() - 20 * DAY));
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockResolvedValue([]);

    const before = await maxTopicId(db, NOW);
    const detail = await runTopicSuggest(deps);
    const created = await newTopics(db, before);
    expect(detail.created).toBe(1);
    expect(created.map((t) => [t.keyword, t.source])).toEqual([[oldest, "evergreen"]]);
  });

  it("has a non-trivial evergreen list without duplicates, every keyword within the search limit", () => {
    const keys = EVERGREEN_TOPICS.map((e) => e.keyword.trim().toLowerCase());
    expect(keys.length).toBeGreaterThanOrEqual(40);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k.length).toBeLessThanOrEqual(50);
  });
});

function byCategory(keyword: string) {
  const e = EVERGREEN_TOPICS.find((x) => x.keyword === keyword)!;
  return e.coupang ?? e.category;
}

async function maxTopicId(db: TestDb, _at: Date): Promise<number> {
  const [row] = await db.select({ m: max(schema.topics.id) }).from(schema.topics);
  return row?.m ?? 0;
}

// 2026-12-21: the lists live in `topic_keywords`, edited in /admin/topics/keywords.
describe("runTopicSuggest: keywords from the DB", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await seededDb();
  });

  it("installs the default lists on the first run, and only once", async () => {
    expect(await ensureDefaultTopicKeywords(db)).toBe(
      Object.values(SEASON_KEYWORDS).reduce((n, l) => n + l.length, 0) + EVERGREEN_TOPICS.length,
    );
    expect(await ensureDefaultTopicKeywords(db)).toBe(0);
    await db.delete(schema.topicKeywords);
    await runTopicSuggest(makeDeps(db));
    expect((await listTopicKeywords(db)).length).toBe(0);
  });

  it("suggests what the operator added and skips what they turned off", async () => {
    await ensureDefaultTopicKeywords(db);
    const kitchen = await categoryIdBySlug(db, "kitchen");
    const november = (await listTopicKeywords(db)).filter((k) => k.kind === "season" && k.month === 11);
    await setTopicKeywordEnabled(db, november[0]!.id, false);
    await addTopicKeyword(db, { kind: "season", month: 11, keyword: "실리콘 김장 장갑", categoryId: kitchen });
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "bestCategories").mockResolvedValue([]);

    await runTopicSuggest(deps, { max: 30 });
    const season = (await newTopics(db)).filter((t) => t.source === "season");
    expect(season.map((t) => t.keyword)).not.toContain(november[0]!.keyword);
    expect(season.find((t) => t.keyword === "실리콘 김장 장갑")?.categoryId).toBe(kitchen);
  });

  it("falls back to best sellers and stops at nothing when every list is empty", async () => {
    await ensureDefaultTopicKeywords(db);
    await db.delete(schema.topicKeywords);
    const detail = await runTopicSuggest(makeDeps(db));
    expect((await newTopics(db)).every((t) => t.source === "best")).toBe(true);
    expect(detail.created).toBe((await newTopics(db)).length);
  });
});
