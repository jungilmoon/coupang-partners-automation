// 03:00 KST price check (docs/plan.md "배치 작업" 세부 규칙).
import { schema, type PostStatus } from "@repo/db";
import { eq, inArray } from "drizzle-orm";
import { CoupangApiError, RateLimitDeferredError } from "@repo/coupang";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  NOW,
  NOW_KST_DATE,
  SEED_BASIS_DATE,
  apiUsageCount,
  createSeededDb,
  makeDeps,
  postById,
  postBySlug,
  productById,
  productIdsOfPost,
  schedulePost,
  type TestDb,
} from "../test-helpers";
import { runPriceCheck } from "./index";
import { priceCheckKeyword } from "./price-check";

// Mock search returns these for any keyword (fixtures/coupang/search.json).
const FIXTURE = [
  { cid: "900000001", price: 89000 },
  { cid: "900000002", price: 54900 },
  { cid: "900000003", price: 129000 },
  { cid: "900000004", price: 74500 },
  { cid: "900000005", price: 239000 },
] as const;

async function setProduct(db: TestDb, id: number, v: Partial<typeof schema.products.$inferInsert>) {
  await db.update(schema.products).set(v).where(eq(schema.products.id, id));
}

async function priceRows(db: TestDb, productIds: number[]) {
  return db.select().from(schema.productPrices).where(inArray(schema.productPrices.productId, productIds));
}

describe("runPriceCheck", () => {
  let db: TestDb;
  let postId: number; // air-fryer-guide, the only published seed post
  let productIds: number[]; // its 5 kitchen products

  beforeEach(async () => {
    db = await createSeededDb();
    const post = await postBySlug(db, "air-fryer-guide");
    postId = post.id;
    productIds = await productIdsOfPost(db, postId);
    expect(productIds).toHaveLength(5);
    // The seed's in-review post would add its own products to every count below.
    await setStatus("winter-camping-guide", "draft");
  });

  async function setStatus(slug: string, status: PostStatus) {
    const p = await postBySlug(db, slug);
    await db.update(schema.posts).set({ status }).where(eq(schema.posts.id, p.id));
    return p.id;
  }

  /** Links the post's products to the search fixture with the given DB prices. */
  async function matchAll(prices: number[] = FIXTURE.map((f) => f.price)) {
    for (const [i, id] of productIds.entries()) {
      await setProduct(db, id, { coupangProductId: FIXTURE[i]!.cid, price: prices[i]! });
    }
  }

  it("searches each product of published posts once and never marks a product missing from results as sold out", async () => {
    // Seed ids are mock-kitchen-N: never in the search results.
    const deps = makeDeps(db);
    const before = await Promise.all(productIds.map((id) => productById(db, id)));
    const pricesBefore = (await priceRows(db, productIds)).length;

    const detail = await runPriceCheck(deps);

    expect(detail).toEqual({ checked: 5, updated: 0, notFound: 5, flagged: 0 });
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(5);
    for (const [i, id] of productIds.entries()) {
      const p = await productById(db, id);
      expect(p.isAvailable).toBe(true);
      expect(p.price).toBe(before[i]!.price);
      expect(p.lastCheckedAt?.toISOString()).toBe(before[i]!.lastCheckedAt?.toISOString());
    }
    expect((await priceRows(db, productIds)).length).toBe(pricesBefore);
    const post = await postById(db, postId);
    expect(post.status).toBe("published");
    expect(post.priceBasisDate).toBe(SEED_BASIS_DATE);
    expect(deps.revalidate).not.toHaveBeenCalled();
  });

  it("does not check products that are only in draft posts", async () => {
    const deps = makeDeps(db);
    const detail = await runPriceCheck(deps);
    expect(detail.checked).toBe(5);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(5);
  });

  it("applies a small price change and moves the post's basis date to the oldest check (KST)", async () => {
    await matchAll([85000, 54900, 129000, 74500, 239000]); // 89,000 vs 85,000: under 10 %
    const deps = makeDeps(db);
    const pricesBefore = (await priceRows(db, productIds)).length;

    const detail = await runPriceCheck(deps);

    expect(detail).toEqual({ checked: 5, updated: 1, notFound: 0, flagged: 0 });
    const first = await productById(db, productIds[0]!);
    expect(first.price).toBe(89000);
    for (const id of productIds) {
      expect((await productById(db, id)).lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
    }
    // One price history row per found product.
    expect((await priceRows(db, productIds)).length).toBe(pricesBefore + 5);
    const post = await postById(db, postId);
    expect(post.status).toBe("published");
    expect(post.priceBasisDate).toBe(NOW_KST_DATE);
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  it("keeps the old basis date while one product of the post is still unchecked", async () => {
    // Only the first product is in the search results.
    await setProduct(db, productIds[0]!, { coupangProductId: "900000001", price: 85000 });
    const deps = makeDeps(db);
    const detail = await runPriceCheck(deps);
    expect(detail).toMatchObject({ checked: 5, updated: 1, notFound: 4, flagged: 0 });
    expect((await postById(db, postId)).priceBasisDate).toBe(SEED_BASIS_DATE);
  });

  it("moves every published or scheduled post with a 10 %+ change to needs_update, and leaves drafts alone", async () => {
    await matchAll([15000, 54900, 129000, 74500, 239000]); // 15,000 → 89,000
    // A scheduled post sharing the changed product, and a draft that also contains it.
    const earbuds = await postBySlug(db, "wireless-earbuds-guide");
    await schedulePost(db, earbuds.id, new Date("2026-11-28T01:00:00Z"));
    await db.insert(schema.postProducts).values({ postId: earbuds.id, productId: productIds[0]!, rank: 6 });
    const camping = await postBySlug(db, "winter-camping-guide"); // draft
    await db.insert(schema.postProducts).values({ postId: camping.id, productId: productIds[0]!, rank: 6 });
    const deps = makeDeps(db);

    const detail = await runPriceCheck(deps);

    // The shared product is checked once (distinct products), plus the earbuds post's 5 digital products.
    expect(detail.checked).toBe(10);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(10);
    expect(detail.flagged).toBe(2);
    const published = await postById(db, postId);
    expect(published.status).toBe("needs_update");
    const scheduled = await postById(db, earbuds.id);
    expect(scheduled.status).toBe("needs_update");
    expect(scheduled.scheduledAt).toBeNull();
    expect((await postById(db, camping.id)).status).toBe("draft");
    expect((await productById(db, productIds[0]!)).price).toBe(89000);
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  // 2026-12-11 production: a flagged post kept its old basis date, so the review screen locked approval.
  it("also moves the basis date of a post it sends to needs_update", async () => {
    await matchAll([15000, 54900, 129000, 74500, 239000]); // 15,000 → 89,000: big change
    await runPriceCheck(makeDeps(db));
    const post = await postById(db, postId);
    expect(post.status).toBe("needs_update");
    expect(post.priceBasisDate).toBe(NOW_KST_DATE);
  });

  // The fixture price is 89,000. Old 80,900 → +10.01 % (big); old 80,910 → +9.99 % (small).
  it("treats a change of 10 % or more as big", async () => {
    await matchAll([80900, 54900, 129000, 74500, 239000]);
    const detail = await runPriceCheck(makeDeps(db));
    expect(detail.flagged).toBe(1);
    expect((await postById(db, postId)).status).toBe("needs_update");
  });

  it("treats a price drop of 10 % or more as big too", async () => {
    await matchAll([99000, 54900, 129000, 74500, 239000]); // 99,000 → 89,000: −10.1 %
    const detail = await runPriceCheck(makeDeps(db));
    expect(detail.flagged).toBe(1);
  });

  it("treats just under 10 % as a small change", async () => {
    await matchAll([80910, 54900, 129000, 74500, 239000]);
    const detail = await runPriceCheck(makeDeps(db));
    expect(detail).toMatchObject({ updated: 1, flagged: 0 });
    expect((await postById(db, postId)).status).toBe("published");
  });

  it("checks at most maxProducts products, least recently checked first (never-checked first)", async () => {
    await matchAll();
    await setProduct(db, productIds[2]!, { lastCheckedAt: null });
    await setProduct(db, productIds[4]!, { lastCheckedAt: new Date("2026-11-01T00:00:00Z") });
    const deps = makeDeps(db);

    const detail = await runPriceCheck(deps, { maxProducts: 2 });

    expect(detail.checked).toBe(2);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(2);
    expect((await productById(db, productIds[2]!)).lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
    expect((await productById(db, productIds[4]!)).lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
    for (const i of [0, 1, 3]) {
      expect((await productById(db, productIds[i]!)).lastCheckedAt?.toISOString()).not.toBe(NOW.toISOString());
    }
  });

  // 2026-12-28: posts sent to review were left out, so their basis date could never recover.
  it.each(["in_review", "needs_update"] as const)("keeps a post in %s fresh without changing its status", async (status) => {
    await matchAll([15000, 54900, 129000, 74500, 239000]); // big change
    await setStatus("air-fryer-guide", status);
    const detail = await runPriceCheck(makeDeps(db));
    expect(detail).toMatchObject({ checked: 5, notFound: 0, flagged: 0 });
    expect(await postById(db, postId)).toMatchObject({ status, priceBasisDate: NOW_KST_DATE });
  });

  it("sends a product that was not found to the back of the queue, without moving its check date", async () => {
    await runPriceCheck(makeDeps(db), { maxProducts: 2 });
    const missed = productIds.slice(0, 2);
    for (const id of missed) {
      expect(await productById(db, id)).toMatchObject({ priceCheckMissedAt: NOW });
      expect((await productById(db, id)).lastCheckedAt?.toISOString()).not.toBe(NOW.toISOString());
    }
    await runPriceCheck(makeDeps(db), { maxProducts: 3 });
    for (const id of productIds) expect((await productById(db, id)).priceCheckMissedAt).not.toBeNull();
  });

  it("checks the stale products of a post in review first, but not again every day when they are not found", async () => {
    const reviewIds = await productIdsOfPost(db, await setStatus("winter-camping-guide", "in_review"));
    const stale = new Date("2026-11-19T00:00:00Z");
    await setProduct(db, reviewIds[0]!, { lastCheckedAt: stale });
    for (const id of productIds) await setProduct(db, id, { lastCheckedAt: new Date("2026-11-10T00:00:00Z") });

    await runPriceCheck(makeDeps(db), { maxProducts: 1 });
    expect((await productById(db, reviewIds[0]!)).priceCheckMissedAt).toEqual(NOW);

    await runPriceCheck(makeDeps(db), { maxProducts: 1 });
    expect((await productById(db, productIds[0]!)).priceCheckMissedAt).toEqual(NOW);
  });

  it("defaults to at most 10 products per run", async () => {
    // Publish the other two seed posts too: 15 distinct products.
    for (const slug of ["winter-camping-guide", "wireless-earbuds-guide"]) {
      const p = await postBySlug(db, slug);
      await db
        .update(schema.posts)
        .set({ status: "published", publishedAt: new Date("2026-11-25T01:00:00Z") })
        .where(eq(schema.posts.id, p.id));
    }
    const detail = await runPriceCheck(makeDeps(db));
    expect(detail.checked).toBe(10);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(10);
  });

  // 2026-12-11 production: names over 50 chars were rejected ("keyword maximum length is 50").
  it("searches with at most 50 characters, cut at a word boundary", async () => {
    const long = "신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 대용량 4.5L 저소음 최대12시간 투명 바스켓형";
    await setProduct(db, productIds[0]!, { name: long });
    const deps = makeDeps(db);
    const search = vi.spyOn(deps.coupang, "search");
    await runPriceCheck(deps);
    const keywords = search.mock.calls.map((c) => c[0]);
    expect(keywords).toHaveLength(5);
    for (const k of keywords) expect(k.length).toBeLessThanOrEqual(50);
    const cut = keywords.find((k) => long.startsWith(k))!;
    expect(cut).toBe("신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 대용량 4.5L 저소음 최대12시간"); // exactly 50
  });

  it("keeps checking the other products when one search fails with a Coupang error", async () => {
    await matchAll();
    const deps = makeDeps(db);
    const real = deps.coupang.search.bind(deps.coupang);
    let n = 0;
    vi.spyOn(deps.coupang, "search").mockImplementation(async (k, o) => {
      if (n++ === 0) throw new CoupangApiError({ endpoint: "search", httpStatus: 200, rCode: "400", rMessage: "bad keyword" });
      return real(k, o);
    });
    const detail = await runPriceCheck(deps);
    expect(detail).toMatchObject({ checked: 5, failed: 1 });
    expect((detail.updated as number) + (detail.notFound as number)).toBeLessThanOrEqual(4);
  });

  it("still stops on a rate-limit deferral so the job is rescheduled", async () => {
    const deps = makeDeps(db);
    vi.spyOn(deps.coupang, "search").mockRejectedValue(new RateLimitDeferredError(new Date(NOW.getTime() + 3_600_000)));
    await expect(runPriceCheck(deps)).rejects.toBeInstanceOf(RateLimitDeferredError);
  });
});

describe("priceCheckKeyword", () => {
  it("keeps names of 50 characters or less (spaces collapsed)", () => {
    expect(priceCheckKeyword("  전기포트   1.7L  ")).toBe("전기포트 1.7L");
    const fifty = "가".repeat(50);
    expect(priceCheckKeyword(fifty)).toBe(fifty);
  });

  it("cuts longer names at the last space within 50 characters", () => {
    const k = priceCheckKeyword("OYEAH 저소음 에어프라이어 4.5L 가정용 AF- 4501 즉시발열 간편세척 대용량 투명창 바스켓");
    expect(k.length).toBeLessThanOrEqual(50);
    expect(k.endsWith(" ")).toBe(false);
    expect("OYEAH 저소음 에어프라이어 4.5L 가정용 AF- 4501 즉시발열 간편세척 대용량 투명창 바스켓".startsWith(k)).toBe(true);
  });

  it("hard-cuts a single word longer than 50 characters", () => {
    expect(priceCheckKeyword("가".repeat(60))).toBe("가".repeat(50));
  });
});
