// 08:30 KST: approved topics → products + partner links → a post in products_collected.
import { isValidSlug, setTopicStatus } from "@repo/content";
import { schema } from "@repo/db";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  NOW,
  NOW_KST_DATE,
  apiUsageCount,
  categoryIdBySlug,
  createSeededDb,
  makeDeps,
  productIdsOfPost,
  type TestDb,
} from "../test-helpers";
import { runCollectProducts } from "./index";

// fixtures/coupang/search.json: the results at or under TOPIC_PRICE_MAX (30,000원), in search order.
const CHEAP = [
  { cid: "900000008", name: "텐트 방수포", price: 19800 },
  { cid: "900000009", name: "텐트 팩 20개", price: 12900 },
  { cid: "900000010", name: "텐트 수납 가방", price: 15900 },
] as const;

// Seed topics: 1-3 approved (each already has a post), 4 제습기 pending (living), 5 held.
const DEHUMIDIFIER_TOPIC = 4;
const STROLLER_TOPIC = 5;

async function postsOfTopic(db: TestDb, topicId: number) {
  return db.select().from(schema.posts).where(eq(schema.posts.topicId, topicId));
}

async function insertApprovedTopic(db: TestDb, v: { title: string; keyword: string; score: number; categorySlug: string }) {
  const [row] = await db
    .insert(schema.topics)
    .values({
      title: v.title,
      keyword: v.keyword,
      score: v.score,
      categoryId: await categoryIdBySlug(db, v.categorySlug),
      source: "manual",
      status: "approved",
    })
    .returning({ id: schema.topics.id });
  return row!.id;
}

describe("runCollectProducts", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("does nothing when every approved topic already has a post", async () => {
    const detail = await runCollectProducts(makeDeps(db));
    expect(detail).toEqual({ topics: 0, products: 0, posts: 0, held: 0 });
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(0);
  });

  describe("for one newly approved topic", () => {
    let detail: Record<string, number>;
    let deps: ReturnType<typeof makeDeps>;

    beforeEach(async () => {
      await setTopicStatus(db, DEHUMIDIFIER_TOPIC, "approved");
      deps = makeDeps(db, { subId: "collect-sub" });
      detail = await runCollectProducts(deps);
    });

    it("reports one topic, three cheap products and one post", () => {
      expect(detail).toEqual({ topics: 1, products: 3, posts: 1, held: 0 });
    });

    it("makes one search call and one deeplink call", async () => {
      expect(await apiUsageCount(db, { endpoint: "search" })).toBe(1);
      expect(await apiUsageCount(db, { endpoint: "deeplink" })).toBe(1);
    });

    it("upserts only the search results at or under 30,000원 into the topic's category with API values", async () => {
      const living = await categoryIdBySlug(db, "living");
      const rows = await db
        .select()
        .from(schema.products)
        .where(inArray(schema.products.coupangProductId, CHEAP.map((t) => t.cid)))
        .orderBy(asc(schema.products.coupangProductId));
      expect(rows.map((r) => [r.coupangProductId, r.name, r.price])).toEqual(CHEAP.map((t) => [t.cid, t.name, t.price]));
      for (const r of rows) {
        expect(r.categoryId).toBe(living);
        expect(r.imageUrl).toBe(`https://mock-image.invalid/${r.coupangProductId}.jpg`);
        expect(r.lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
        expect(r.isAvailable).toBe(true);
      }
      const history = await db
        .select()
        .from(schema.productPrices)
        .where(inArray(schema.productPrices.productId, rows.map((r) => r.id)));
      expect(history).toHaveLength(3);
      // Pricier results (32,900원, 89,000원, ...) are not stored.
      for (const cid of ["900000001", "900000006"]) {
        expect(await db.select().from(schema.products).where(eq(schema.products.coupangProductId, cid))).toHaveLength(0);
      }
    });

    it("creates a products_collected guide post for the topic", async () => {
      const [post] = await postsOfTopic(db, DEHUMIDIFIER_TOPIC);
      expect(post).toBeDefined();
      expect(post!.type).toBe("guide");
      expect(post!.status).toBe("products_collected");
      expect(post!.title).toBe("제습기 고르는 법");
      expect(post!.categoryId).toBe(await categoryIdBySlug(db, "living"));
      expect(post!.bodyJson).toEqual({});
      expect(isValidSlug(post!.slug)).toBe(true);
      expect(post!.priceBasisDate).toBe(NOW_KST_DATE);
      expect(post!.scheduledAt).toBeNull();
      expect(post!.publishedAt).toBeNull();
    });

    it("links the 3 products in search order with new partner links and empty pros/cons", async () => {
      const [post] = await postsOfTopic(db, DEHUMIDIFIER_TOPIC);
      const rows = await db
        .select({ pp: schema.postProducts, p: schema.products, l: schema.links })
        .from(schema.postProducts)
        .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
        .innerJoin(schema.links, eq(schema.links.id, schema.postProducts.linkId))
        .where(eq(schema.postProducts.postId, post!.id))
        .orderBy(asc(schema.postProducts.rank));
      expect(rows.map((r) => r.pp.rank)).toEqual([1, 2, 3]);
      expect(rows.map((r) => r.p.coupangProductId)).toEqual(CHEAP.map((t) => t.cid));
      for (const r of rows) {
        expect(r.l.productId).toBe(r.p.id);
        expect(r.l.subId).toBe("collect-sub");
        expect(r.l.deeplinkUrl).toMatch(/^https:\/\/mock-deeplink\.invalid\/s\/[1-3]$/);
        expect(r.pp.pros).toEqual([]);
        expect(r.pp.cons).toEqual([]);
      }
    });

    it("does not collect the same topic again", async () => {
      const again = await runCollectProducts(makeDeps(db));
      expect(again).toEqual({ topics: 0, products: 0, posts: 0, held: 0 });
      expect(await postsOfTopic(db, DEHUMIDIFIER_TOPIC)).toHaveLength(1);
    });
  });

  it("ignores pending, held and rejected topics", async () => {
    await setTopicStatus(db, STROLLER_TOPIC, "held");
    const detail = await runCollectProducts(makeDeps(db));
    expect(detail.topics).toBe(0);
    expect(await postsOfTopic(db, DEHUMIDIFIER_TOPIC)).toHaveLength(0);
  });

  // 2026-12-20: by score, two topics a person approved on 12-13 waited a week while newer,
  // higher-scoring auto-approved topics went first. Oldest first; score only breaks ties.
  it("takes at most maxTopics (default 3, 2026-12-21: three posts a day), oldest topic first, then highest score", async () => {
    const DAY = 24 * 3_600_000;
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY);
    const old = await insertApprovedTopic(db, { title: "제습기 오래된 주제", keyword: "제습기", score: 0.4, categorySlug: "living" });
    const sameDayLow = await insertApprovedTopic(db, { title: "텐트 고르는 법", keyword: "텐트", score: 0.5, categorySlug: "camping" });
    const sameDayHigh = await insertApprovedTopic(db, { title: "유모차 고르는 법", keyword: "유모차", score: 0.8, categorySlug: "baby" });
    const best = await insertApprovedTopic(db, { title: "가습기 고르는 법", keyword: "가습기", score: 0.99, categorySlug: "living" });
    await db.update(schema.topics).set({ createdAt: at(7) }).where(eq(schema.topics.id, old));
    await db.update(schema.topics).set({ createdAt: at(3) }).where(inArray(schema.topics.id, [sameDayLow, sameDayHigh]));
    await db.update(schema.topics).set({ createdAt: at(0) }).where(eq(schema.topics.id, best));

    const detail = await runCollectProducts(makeDeps(db));

    expect(detail.topics).toBe(3);
    expect(detail.posts).toBe(3);
    expect(await postsOfTopic(db, old)).toHaveLength(1);
    expect(await postsOfTopic(db, sameDayHigh)).toHaveLength(1);
    expect(await postsOfTopic(db, sameDayLow)).toHaveLength(1);
    expect(await postsOfTopic(db, best)).toHaveLength(0);
    // One search per topic.
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(3);
    // Every post gets its own valid, unique slug.
    const slugs = (await db.select({ slug: schema.posts.slug }).from(schema.posts)).map((r) => r.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("honours a smaller maxTopics", async () => {
    await setTopicStatus(db, DEHUMIDIFIER_TOPIC, "approved");
    await setTopicStatus(db, STROLLER_TOPIC, "approved");
    const detail = await runCollectProducts(makeDeps(db), { maxTopics: 1 });
    expect(detail.topics).toBe(1);
    expect(await postsOfTopic(db, DEHUMIDIFIER_TOPIC)).toHaveLength(1);
  });

  it("with topicId collects only that topic", async () => {
    await setTopicStatus(db, DEHUMIDIFIER_TOPIC, "approved");
    await insertApprovedTopic(db, { title: "가습기 고르는 법", keyword: "가습기", score: 0.9, categorySlug: "living" });
    const detail = await runCollectProducts(makeDeps(db), { topicId: DEHUMIDIFIER_TOPIC });
    expect(detail.topics).toBe(1);
    expect(await postsOfTopic(db, DEHUMIDIFIER_TOPIC)).toHaveLength(1);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(1);
  });

  it("with topicId throws for a topic that is not approved, and calls nothing", async () => {
    await expect(runCollectProducts(makeDeps(db), { topicId: DEHUMIDIFIER_TOPIC })).rejects.toThrow();
    expect(await postsOfTopic(db, DEHUMIDIFIER_TOPIC)).toHaveLength(0);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(0);
  });

  it("with topicId throws for a missing topic", async () => {
    await expect(runCollectProducts(makeDeps(db), { topicId: 999_999 })).rejects.toThrow();
  });
});

// 2026-12-13: Coupang search often lists the same product twice (options of one item). Linking it
// twice broke the post_products primary key, and the post was already saved, so an empty post
// stayed behind and blocked the 09:00 draft queue.
describe("runCollectProducts: duplicate products and partial failures", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("uses each Coupang product once when the search lists it twice", async () => {
    // The mock returns every fixture product twice for this keyword: A, A, B, B, C, C, …
    const topicId = await insertApprovedTopic(db, { title: "중복 고르는 법", keyword: "__duplicates__", score: 0.99, categorySlug: "camping" });
    const detail = await runCollectProducts(makeDeps(db), { topicId });
    const [post] = await postsOfTopic(db, topicId);
    expect(post).toBeDefined();
    const productIds = await productIdsOfPost(db, post!.id);
    expect(new Set(productIds).size).toBe(productIds.length);
    expect(productIds.length).toBe(3);
    expect(detail).toMatchObject({ topics: 1, posts: 1, products: 3 });
  });

  // 2026-12-21: a topic without enough cheap products is held (not retried every day).
  it("holds a topic with fewer than 3 products at or under 30,000원 and makes no post", async () => {
    const topicId = await insertApprovedTopic(db, { title: "비싼 텐트 고르는 법", keyword: "텐트", score: 0.99, categorySlug: "camping" });
    const deps = makeDeps(db);
    const search = deps.coupang.search.bind(deps.coupang);
    deps.coupang.search = async (keyword, opts) => {
      const r = await search(keyword, opts);
      return { ...r, productData: r.productData.filter((p) => p.productPrice !== 12900 && p.productPrice !== 15900) };
    };
    const detail = await runCollectProducts(deps, { topicId });
    expect(detail).toEqual({ topics: 1, products: 0, posts: 0, held: 1 });
    expect(await postsOfTopic(db, topicId)).toHaveLength(0);
    const [t] = await db.select().from(schema.topics).where(eq(schema.topics.id, topicId));
    expect(t!.status).toBe("held");
    expect(t!.scoreReason).toBe("상품 수집 보류: 30,000원 이하 상품이 1개뿐입니다(3개 필요).");
  });

  it("leaves no post behind when linking the products fails, so the topic is collected again", async () => {
    const topicId = await insertApprovedTopic(db, { title: "실패 고르는 법", keyword: "텐트", score: 0.99, categorySlug: "camping" });
    await db.execute(sql`create function fail_post_products() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`);
    await db.execute(sql`create trigger fail_pp before insert on post_products for each row execute function fail_post_products()`);

    await expect(runCollectProducts(makeDeps(db), { topicId })).rejects.toThrow();
    expect(await postsOfTopic(db, topicId)).toHaveLength(0);

    await db.execute(sql`drop trigger fail_pp on post_products`);
    await runCollectProducts(makeDeps(db), { topicId });
    expect(await postsOfTopic(db, topicId)).toHaveLength(1);
  });
});
