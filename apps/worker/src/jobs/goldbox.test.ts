// 07:40 KST gold box collection for /deals.
import { listDeals } from "@repo/content";
import { schema } from "@repo/db";
import { asc, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  NOW,
  NOW_KST_DATE,
  apiUsageCount,
  categoryIdBySlug,
  createSeededDb,
  makeDeps,
  type TestDb,
} from "../test-helpers";
import { runGoldbox } from "./index";

// fixtures/coupang/goldbox.json
const GOLDBOX = [
  { cid: "900000200", name: "무선 이어폰", price: 39900, rocket: true, category: "digital" },
  { cid: "900000201", name: "제습기 10L", price: 189000, rocket: true, category: "living" },
  { cid: "900000202", name: "캠핑 의자", price: 24900, rocket: false, category: "camping" },
] as const;
const CIDS = GOLDBOX.map((g) => g.cid);

async function goldboxProducts(db: TestDb) {
  return db
    .select()
    .from(schema.products)
    .where(inArray(schema.products.coupangProductId, [...CIDS]))
    .orderBy(asc(schema.products.coupangProductId));
}

async function dealsOf(db: TestDb, date: string) {
  return db.select().from(schema.deals).where(eq(schema.deals.dealDate, date)).orderBy(asc(schema.deals.rank));
}

describe("runGoldbox", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("makes one goldbox call and one deeplink call for all products", async () => {
    const detail = await runGoldbox(makeDeps(db));
    expect(detail).toEqual({ deals: 3 });
    expect(await apiUsageCount(db, { endpoint: "goldbox" })).toBe(1);
    expect(await apiUsageCount(db, { endpoint: "deeplink" })).toBe(1);
  });

  it("upserts products with API name, price, image, rocket flag, category and check time", async () => {
    await runGoldbox(makeDeps(db));
    const rows = await goldboxProducts(db);
    expect(rows).toHaveLength(3);
    for (const [i, g] of GOLDBOX.entries()) {
      const p = rows[i]!;
      expect(p.name).toBe(g.name);
      expect(p.price).toBe(g.price);
      expect(p.imageUrl).toBe(`https://mock-image.invalid/${g.cid}.jpg`);
      expect(p.isRocket).toBe(g.rocket);
      expect(p.isAvailable).toBe(true);
      expect(p.lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
      expect(p.categoryId).toBe(await categoryIdBySlug(db, g.category));
    }
  });

  it("leaves the category empty when categoryName matches no category", async () => {
    await db.update(schema.categories).set({ name: "아웃도어" }).where(eq(schema.categories.slug, "camping"));
    await runGoldbox(makeDeps(db));
    const chair = (await goldboxProducts(db)).find((p) => p.coupangProductId === "900000202")!;
    expect(chair.categoryId).toBeNull();
  });

  it("updates an existing product instead of inserting a duplicate", async () => {
    const [existing] = await db
      .insert(schema.products)
      .values({ coupangProductId: "900000200", name: "옛 이름", price: 50000, isAvailable: false })
      .returning();
    await runGoldbox(makeDeps(db));
    const rows = await goldboxProducts(db);
    expect(rows).toHaveLength(3);
    const earbuds = rows.find((p) => p.coupangProductId === "900000200")!;
    expect(earbuds.id).toBe(existing!.id);
    expect(earbuds.name).toBe("무선 이어폰");
    expect(earbuds.price).toBe(39900);
    expect(earbuds.isAvailable).toBe(true);
  });

  it("records a price history row per product", async () => {
    await runGoldbox(makeDeps(db));
    const ids = (await goldboxProducts(db)).map((p) => p.id);
    const history = await db.select().from(schema.productPrices).where(inArray(schema.productPrices.productId, ids));
    expect(history.map((h) => h.price).sort((a, b) => a - b)).toEqual([24900, 39900, 189000]);
  });

  it("creates partner links tagged with the worker's Sub ID", async () => {
    await runGoldbox(makeDeps(db, { subId: "deals-sub" }));
    const ids = (await goldboxProducts(db)).map((p) => p.id);
    const links = await db.select().from(schema.links).where(inArray(schema.links.productId, ids));
    expect(links).toHaveLength(3);
    for (const l of links) {
      expect(l.subId).toBe("deals-sub");
      expect(l.deeplinkUrl).toMatch(/^https:\/\/mock-deeplink\.invalid\/s\/[123]$/);
    }
    expect(new Set(links.map((l) => l.deeplinkUrl)).size).toBe(3);
  });

  it("stores today's (KST) deals ranked 1..n in API order", async () => {
    await runGoldbox(makeDeps(db));
    const deals = await dealsOf(db, NOW_KST_DATE);
    const byId = new Map((await goldboxProducts(db)).map((p) => [p.id, p.coupangProductId]));
    expect(deals.map((d) => d.rank)).toEqual([1, 2, 3]);
    expect(deals.map((d) => byId.get(d.productId))).toEqual([...CIDS]);
  });

  it("uses the KST date: 23:00 UTC on the 26th is already the 27th in Seoul", async () => {
    await runGoldbox(makeDeps(db, { now: new Date("2026-11-26T23:00:00Z") }));
    expect(await dealsOf(db, "2026-11-27")).toHaveLength(3);
    expect(await dealsOf(db, "2026-11-26")).toHaveLength(0);
  });

  it("running twice on the same day replaces today's deals and does not duplicate products", async () => {
    await runGoldbox(makeDeps(db));
    await runGoldbox(makeDeps(db, { now: new Date(NOW.getTime() + 2 * 3_600_000) }));
    expect(await dealsOf(db, NOW_KST_DATE)).toHaveLength(3);
    expect(await goldboxProducts(db)).toHaveLength(3);
  });

  it("keeps deals of other days", async () => {
    const [p] = await db.select().from(schema.products).limit(1);
    await db.insert(schema.deals).values({ dealDate: "2026-11-26", productId: p!.id, rank: 1 });
    await runGoldbox(makeDeps(db));
    expect(await dealsOf(db, "2026-11-26")).toHaveLength(1);
  });

  it("asks the site to refresh its cache, and /deals can read the result", async () => {
    const deps = makeDeps(db);
    await runGoldbox(deps);
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
    const deals = await listDeals(db, NOW_KST_DATE);
    expect(deals.map((d) => d.name)).toEqual(GOLDBOX.map((g) => g.name));
    expect(deals.every((d) => d.linkId !== null && d.basisDate === NOW_KST_DATE)).toBe(true);
  });
});
