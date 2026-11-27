// Step 8: click tracking and performance reports (attribution of Coupang order rows to posts via /go clicks).
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { listTopics } from "./admin-queries";
import * as contentIndex from "./index";
import {
  categoryPerformance,
  dailySeries,
  defaultRange,
  referrerBreakdown,
  reportByCategory,
  reportByPost,
  rescoreTopics,
  toCsv,
} from "./reports";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/** 2026-11-27 12:00 KST. defaultRange(NOW) = 2026-11-14 .. 2026-11-27. */
const NOW = new Date("2026-11-27T03:00:00Z");
const RANGE = { from: "2026-11-14", to: "2026-11-27" };
const UNCATEGORIZED = "분류 없음";
const DIRECT = "(직접·알 수 없음)";

/** A moment on a KST calendar day. */
const kst = (date: string, time = "12:00") => new Date(`${date}T${time}:00+09:00`);

async function clearPerformance(db: TestDb) {
  await db.delete(schema.clicks);
  await db.delete(schema.reportOrders);
  await db.delete(schema.reportDaily);
}

async function postIdBySlug(db: TestDb, slug: string) {
  const [p] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  if (!p) throw new Error(`no post ${slug}`);
  return p.id;
}

async function categoryIdBySlug(db: TestDb, slug: string) {
  const [c] = await db.select().from(schema.categories).where(eq(schema.categories.slug, slug));
  if (!c) throw new Error(`no category ${slug}`);
  return c.id;
}

/** Seed product (by mock coupang id) and its seed link. */
async function productAndLink(db: TestDb, coupangProductId: string) {
  const [p] = await db.select().from(schema.products).where(eq(schema.products.coupangProductId, coupangProductId));
  if (!p) throw new Error(`no product ${coupangProductId}`);
  const [l] = await db.select().from(schema.links).where(eq(schema.links.productId, p.id));
  if (!l) throw new Error(`no link for ${coupangProductId}`);
  return { productId: p.id, linkId: l.id };
}

async function addClicks(
  db: TestDb,
  n: number,
  v: { linkId: number; postId: number | null; at: Date; referrer?: string | null },
) {
  await db.insert(schema.clicks).values(
    Array.from({ length: n }, () => ({ linkId: v.linkId, postId: v.postId, referrer: v.referrer ?? null, clickedAt: v.at })),
  );
}

async function addOrder(
  db: TestDb,
  v: { date: string; coupangProductId: string; quantity: number; commission: number; gmv?: number; productName?: string },
) {
  await db.insert(schema.reportOrders).values({
    date: v.date,
    subId: "mock",
    coupangProductId: v.coupangProductId,
    productName: v.productName ?? null,
    quantity: v.quantity,
    gmv: v.gmv ?? v.commission * 30,
    commission: v.commission,
  });
}

/**
 * The scenario used by most tests (range 2026-11-14..2026-11-27):
 *
 * Posts
 *  - P1 air-fryer-guide (published, 주방) with mock-kitchen-1 (K1) and mock-kitchen-2 (K2)
 *  - P4 digital-kitchen-picks (published, 디지털), a new post that also links K1, plus mock-digital-1 (D1)
 *  - P2 winter-camping-guide (made published, 캠핑) with mock-camping-2 (C2)
 *
 * Clicks in range (12 total)
 *  - K1/P1 x3 on 11-20 (google x2, naver x1)
 *  - K1/P4 x1 on 11-21 (no referrer)
 *  - K1/no post x2 on 11-21 (no referrer)                     → never used for splitting
 *  - K2/P1 x1 at 11-14 00:00 KST (google)                     → first instant of the range
 *  - K2/P1 x1 on 11-22 (no referrer)
 *  - C1 (mock-camping-1)/no post x1 on 11-22 (no referrer)
 *  - D1/P4 x2 on 11-26 (naver)
 *  - C2/P2 x1 on 11-26 (google)
 * Clicks out of range
 *  - K1/P4 x5 at 11-13 23:59 KST (bing), K1/P1 x1 at 11-28 00:00 KST (bing)
 *
 * Orders in range (quantity 9, commission 8870)
 *  - 11-21 K1 qty 4 / 4000  → P1:P4 = 3:1 → P1 3 / 3000, P4 1 / 1000
 *  - 11-22 K2 qty 1 / 700   → P1 1 / 700
 *  - 11-23 C1 qty 1 / 2670  → only no-post clicks → unattributed (product category 캠핑)
 *  - 11-24 unknown product 900000001 qty 2 / 500 → unattributed (분류 없음)
 *  - 11-25 K1 qty 1 / 1000  → 3:1 → P1 0.75 / 750, P4 0.25 / 250
 * Orders out of range
 *  - 11-10 K1 qty 9 / 9999, 11-28 K1 qty 9 / 9999
 *
 * Expected per post: P1 clicks 5, orders 4.75, commission 4450
 *                    P4 clicks 3, orders 1.25, commission 1250
 *                    P2 clicks 1, orders 0,    commission 0
 * Unattributed: orders 3, commission 3170.
 */
async function seedScenario(db: TestDb) {
  await clearPerformance(db);
  const p1 = await postIdBySlug(db, "air-fryer-guide");
  const p2 = await postIdBySlug(db, "winter-camping-guide");
  await db.update(schema.posts).set({ status: "published", publishedAt: kst("2026-11-10") }).where(eq(schema.posts.id, p2));

  const k1 = await productAndLink(db, "mock-kitchen-1");
  const k2 = await productAndLink(db, "mock-kitchen-2");
  const c1 = await productAndLink(db, "mock-camping-1");
  const c2 = await productAndLink(db, "mock-camping-2");
  const d1 = await productAndLink(db, "mock-digital-1");

  const digital = await categoryIdBySlug(db, "digital");
  const [p4row] = await db
    .insert(schema.posts)
    .values({
      type: "guide",
      slug: "digital-kitchen-picks",
      title: "주방에서도 쓰는 디지털 소품",
      categoryId: digital,
      bodyJson: {},
      status: "published",
      publishedAt: kst("2026-11-12"),
      priceBasisDate: "2026-11-25",
    })
    .returning({ id: schema.posts.id });
  const p4 = p4row!.id;
  await db.insert(schema.postProducts).values([
    { postId: p4, productId: k1.productId, linkId: k1.linkId, rank: 1, pros: [], cons: [] },
    { postId: p4, productId: d1.productId, linkId: d1.linkId, rank: 2, pros: [], cons: [] },
  ]);

  const google = "https://www.google.com/search";
  const naver = "https://search.naver.com/search.naver";
  const bing = "https://www.bing.com/search";

  await addClicks(db, 2, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20"), referrer: google });
  await addClicks(db, 1, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20", "13:00"), referrer: naver });
  await addClicks(db, 1, { linkId: k1.linkId, postId: p4, at: kst("2026-11-21") });
  await addClicks(db, 2, { linkId: k1.linkId, postId: null, at: kst("2026-11-21") });
  await addClicks(db, 1, { linkId: k2.linkId, postId: p1, at: kst("2026-11-14", "00:00"), referrer: google });
  await addClicks(db, 1, { linkId: k2.linkId, postId: p1, at: kst("2026-11-22") });
  await addClicks(db, 1, { linkId: c1.linkId, postId: null, at: kst("2026-11-22") });
  await addClicks(db, 2, { linkId: d1.linkId, postId: p4, at: kst("2026-11-26"), referrer: naver });
  await addClicks(db, 1, { linkId: c2.linkId, postId: p2, at: kst("2026-11-26"), referrer: google });
  // Out of range (KST calendar): one minute before the range, and the first instant after it.
  await addClicks(db, 5, { linkId: k1.linkId, postId: p4, at: kst("2026-11-13", "23:59"), referrer: bing });
  await addClicks(db, 1, { linkId: k1.linkId, postId: p1, at: kst("2026-11-28", "00:00"), referrer: bing });

  await addOrder(db, { date: "2026-11-21", coupangProductId: "mock-kitchen-1", quantity: 4, commission: 4000 });
  await addOrder(db, { date: "2026-11-22", coupangProductId: "mock-kitchen-2", quantity: 1, commission: 700 });
  await addOrder(db, { date: "2026-11-23", coupangProductId: "mock-camping-1", quantity: 1, commission: 2670 });
  await addOrder(db, { date: "2026-11-24", coupangProductId: "900000001", quantity: 2, commission: 500, productName: "알 수 없는 상품" });
  await addOrder(db, { date: "2026-11-25", coupangProductId: "mock-kitchen-1", quantity: 1, commission: 1000 });
  await addOrder(db, { date: "2026-11-10", coupangProductId: "mock-kitchen-1", quantity: 9, commission: 9999 });
  await addOrder(db, { date: "2026-11-28", coupangProductId: "mock-kitchen-1", quantity: 9, commission: 9999 });

  return { p1, p2, p4, k1, k2, c1, c2, d1 };
}

describe("reports: exports", () => {
  it("are exported from the package index", () => {
    expect(contentIndex.defaultRange).toBe(defaultRange);
    expect(contentIndex.reportByPost).toBe(reportByPost);
    expect(contentIndex.reportByCategory).toBe(reportByCategory);
    expect(contentIndex.dailySeries).toBe(dailySeries);
    expect(contentIndex.referrerBreakdown).toBe(referrerBreakdown);
    expect(contentIndex.categoryPerformance).toBe(categoryPerformance);
    expect(contentIndex.rescoreTopics).toBe(rescoreTopics);
    expect(contentIndex.toCsv).toBe(toCsv);
  });
});

describe("defaultRange", () => {
  it("covers the last 14 KST days, today included", () => {
    expect(defaultRange(NOW)).toEqual({ from: "2026-11-14", to: "2026-11-27" });
  });

  it("uses the KST date: 15:30 UTC on the 26th is already the 27th", () => {
    expect(defaultRange(new Date("2026-11-26T15:30:00Z"))).toEqual({ from: "2026-11-14", to: "2026-11-27" });
  });

  it("uses the KST date: 14:59 UTC on the 26th is still the 26th", () => {
    expect(defaultRange(new Date("2026-11-26T14:59:00Z"))).toEqual({ from: "2026-11-13", to: "2026-11-26" });
  });

  it("accepts a custom number of days (inclusive)", () => {
    expect(defaultRange(NOW, 7)).toEqual({ from: "2026-11-21", to: "2026-11-27" });
    expect(defaultRange(NOW, 1)).toEqual({ from: "2026-11-27", to: "2026-11-27" });
    expect(defaultRange(NOW, 30)).toEqual({ from: "2026-10-29", to: "2026-11-27" });
  });

  it("crosses month and year boundaries", () => {
    expect(defaultRange(new Date("2026-03-01T00:00:00Z"))).toEqual({ from: "2026-02-16", to: "2026-03-01" });
    expect(defaultRange(new Date("2027-01-03T00:00:00Z"), 7)).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });
});

describe("toCsv", () => {
  it("neutralizes spreadsheet formulas in text cells (=, +, -, @) but keeps plain numbers", () => {
    const csv = toCsv(
      [{ t: '=HYPERLINK("http://evil.invalid","x")', p: "+1", m: "-x", a: "@SUM(A1)", n: -5 }],
      [
        { key: "t", label: "t" },
        { key: "p", label: "p" },
        { key: "m", label: "m" },
        { key: "a", label: "a" },
        { key: "n", label: "n" },
      ],
    );
    const line = csv.split("\r\n")[1]!;
    expect(line).toContain(`"'=HYPERLINK(""http://evil.invalid"",""x"")"`);
    expect(line).toContain(",'+1,");
    expect(line).toContain(",'-x,");
    expect(line).toContain(",'@SUM(A1),");
    expect(line.endsWith(",-5")).toBe(true);
  });

  const cols = [
    { key: "title", label: "제목" },
    { key: "clicks", label: "클릭" },
    { key: "rate", label: "전환율" },
  ];

  it("starts with a UTF-8 BOM, then a header line of labels", () => {
    const csv = toCsv([], cols);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")[0]).toBe("제목,클릭,전환율");
  });

  it("writes one CRLF-separated line per row in column order, numbers as plain digits", () => {
    const csv = toCsv(
      [
        { clicks: 1200, title: "에어프라이어", rate: 0.0125, extra: "ignored" },
        { title: "캠핑", clicks: 0, rate: 1 },
      ],
      cols,
    );
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines).toEqual(["제목,클릭,전환율", "에어프라이어,1200,0.0125", "캠핑,0,1"]);
    expect(csv).not.toMatch(/[^\r]\n/);
  });

  it("writes null and undefined as empty fields", () => {
    const csv = toCsv([{ title: null, clicks: undefined, rate: null }, { title: "x" }], cols);
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines.slice(1)).toEqual([",,", "x,,"]);
  });

  it("quotes fields with a comma, a quote or a newline, doubling quotes", () => {
    const csv = toCsv(
      [
        { title: "가, 나", clicks: 1, rate: 0 },
        { title: '그 "추천" 상품', clicks: 2, rate: 0 },
        { title: "첫 줄\n둘째 줄", clicks: 3, rate: 0 },
        { title: "plain", clicks: 4, rate: 0 },
      ],
      cols,
    );
    const body = csv.slice(1);
    expect(body).toContain('"가, 나",1,0\r\n');
    expect(body).toContain('"그 ""추천"" 상품",2,0\r\n');
    expect(body).toContain('"첫 줄\n둘째 줄",3,0\r\n');
    expect(body).toContain("\r\nplain,4,0");
  });

  it("quotes labels that need it", () => {
    const csv = toCsv([], [{ key: "a", label: "주문, 건" }, { key: "b", label: "수수료" }]);
    expect(csv.slice(1).split("\r\n")[0]).toBe('"주문, 건",수수료');
  });
});

describe("reports with the seed DB", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db, { now: NOW });
  });

  describe("reportByPost", () => {
    it("attributes orders to posts by their click share on the ordered product", async () => {
      const ids = await seedScenario(db);
      const { rows } = await reportByPost(db, RANGE);
      expect(rows).toEqual([
        {
          postId: ids.p1,
          title: "에어프라이어 고르는 법과 추천 5선",
          slug: "air-fryer-guide",
          status: "published",
          categoryName: "주방",
          clicks: 5,
          orders: 4.75,
          commission: 4450,
          conversionRate: 0.95,
        },
        {
          postId: ids.p4,
          title: "주방에서도 쓰는 디지털 소품",
          slug: "digital-kitchen-picks",
          status: "published",
          categoryName: "디지털",
          clicks: 3,
          orders: 1.25,
          commission: 1250,
          conversionRate: expect.closeTo(0.4167, 4),
        },
        {
          postId: ids.p2,
          title: "동계 캠핑 준비물 고르는 법과 추천 5선",
          slug: "winter-camping-guide",
          status: "published",
          categoryName: "캠핑",
          clicks: 1,
          orders: 0,
          commission: 0,
          conversionRate: 0,
        },
      ]);
    });

    it("reports orders without any post click as unattributed (글 밖에서 발생)", async () => {
      await seedScenario(db);
      const { unattributed } = await reportByPost(db, RANGE);
      expect(unattributed).toEqual({ orders: 3, commission: 3170 });
    });

    it("keeps the invariant: attributed + unattributed = all report_orders in range", async () => {
      await seedScenario(db);
      const { rows, unattributed } = await reportByPost(db, RANGE);
      const orders = rows.reduce((n, r) => n + r.orders, 0) + unattributed.orders;
      const commission = rows.reduce((n, r) => n + r.commission, 0) + unattributed.commission;
      expect(Math.abs(orders - 9)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(commission - 8870)).toBeLessThanOrEqual(rows.length);
    });

    it("ignores clicks and orders outside the range (KST calendar days, both ends inclusive)", async () => {
      const ids = await seedScenario(db);
      // Only 2026-11-14: the single K2/P1 click at 00:00 KST; no orders that day.
      const day = await reportByPost(db, { from: "2026-11-14", to: "2026-11-14" });
      expect(day.rows).toEqual([expect.objectContaining({ postId: ids.p1, clicks: 1, orders: 0, commission: 0, conversionRate: 0 })]);
      expect(day.unattributed).toEqual({ orders: 0, commission: 0 });

      // Only 2026-11-13: five K1/P4 clicks at 23:59 KST; the out-of-range 11-10 order is still ignored.
      const before = await reportByPost(db, { from: "2026-11-13", to: "2026-11-13" });
      expect(before.rows).toEqual([expect.objectContaining({ postId: ids.p4, clicks: 5, orders: 0, commission: 0 })]);
    });

    it("splits using only the clicks inside the range", async () => {
      const ids = await seedScenario(db);
      // 11-13..11-21: K1 clicks with a post are P4 x5 (11-13) + P1 x3 (11-20) + P4 x1 (11-21) → P1:P4 = 3:6.
      // The 11-21 K1 order (qty 4 / 4000) → P1 1.33 / 1333, P4 2.67 / 2667.
      const { rows } = await reportByPost(db, { from: "2026-11-13", to: "2026-11-21" });
      const p1 = rows.find((r) => r.postId === ids.p1)!;
      const p4 = rows.find((r) => r.postId === ids.p4)!;
      expect(p1).toMatchObject({ clicks: 4, orders: 1.33 });
      expect(p1.commission).toBeGreaterThanOrEqual(1333);
      expect(p1.commission).toBeLessThanOrEqual(1334);
      expect(p4).toMatchObject({ clicks: 6, orders: 2.67 });
      expect(p4.commission).toBeGreaterThanOrEqual(2666);
      expect(p4.commission).toBeLessThanOrEqual(2667);
      expect(p1.commission + p4.commission).toBeGreaterThanOrEqual(3999);
      expect(p1.commission + p4.commission).toBeLessThanOrEqual(4001);
    });

    it("rounds fractional orders to 2 decimals and commission to whole won", async () => {
      await clearPerformance(db);
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      const p2 = await postIdBySlug(db, "winter-camping-guide");
      const p3 = await postIdBySlug(db, "wireless-earbuds-guide");
      const k1 = await productAndLink(db, "mock-kitchen-1");
      for (const postId of [p1, p2, p3]) await addClicks(db, 1, { linkId: k1.linkId, postId, at: kst("2026-11-20") });
      await addOrder(db, { date: "2026-11-20", coupangProductId: "mock-kitchen-1", quantity: 1, commission: 1000 });

      const { rows, unattributed } = await reportByPost(db, RANGE);
      expect(rows).toHaveLength(3);
      for (const r of rows) {
        expect(r.orders).toBe(0.33);
        expect(Number.isInteger(r.commission)).toBe(true);
        expect(r.commission).toBeGreaterThanOrEqual(333);
        expect(r.commission).toBeLessThanOrEqual(334);
        expect(r.conversionRate).toBe(0.33);
      }
      expect(unattributed).toEqual({ orders: 0, commission: 0 });
      const total = rows.reduce((n, r) => n + r.commission, 0);
      expect(Math.abs(total - 1000)).toBeLessThanOrEqual(rows.length);
    });

    it("rounds the conversion rate to 4 decimals", async () => {
      await clearPerformance(db);
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 3, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20") });
      await addOrder(db, { date: "2026-11-20", coupangProductId: "mock-kitchen-1", quantity: 2, commission: 900 });
      const { rows } = await reportByPost(db, RANGE);
      expect(rows).toEqual([expect.objectContaining({ postId: p1, clicks: 3, orders: 2, commission: 900, conversionRate: 0.6667 })]);
    });

    it("sorts by commission desc, then clicks desc", async () => {
      await clearPerformance(db);
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      const p2 = await postIdBySlug(db, "winter-camping-guide");
      const p3 = await postIdBySlug(db, "wireless-earbuds-guide");
      const c1 = await productAndLink(db, "mock-camping-1");
      const d1 = await productAndLink(db, "mock-digital-1");
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 1, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20") });
      await addClicks(db, 4, { linkId: c1.linkId, postId: p2, at: kst("2026-11-20") });
      await addClicks(db, 2, { linkId: d1.linkId, postId: p3, at: kst("2026-11-20") });
      await addOrder(db, { date: "2026-11-20", coupangProductId: "mock-kitchen-1", quantity: 1, commission: 100 });
      const { rows } = await reportByPost(db, RANGE);
      expect(rows.map((r) => r.postId)).toEqual([p1, p2, p3]);
    });

    it("returns no rows and zero unattributed for an empty range", async () => {
      await seedScenario(db);
      expect(await reportByPost(db, { from: "2026-12-01", to: "2026-12-14" })).toEqual({
        rows: [],
        unattributed: { orders: 0, commission: 0 },
      });
    });

    it("gives categoryName null for a post without a category", async () => {
      await clearPerformance(db);
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      await db.update(schema.posts).set({ categoryId: null }).where(eq(schema.posts.id, p1));
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 1, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20") });
      const { rows } = await reportByPost(db, RANGE);
      expect(rows).toEqual([expect.objectContaining({ postId: p1, categoryName: null, clicks: 1 })]);
    });
  });

  describe("reportByCategory", () => {
    it("groups post rows by post category and unattributed orders by product category", async () => {
      await seedScenario(db);
      const kitchen = await categoryIdBySlug(db, "kitchen");
      const camping = await categoryIdBySlug(db, "camping");
      const digital = await categoryIdBySlug(db, "digital");
      const rows = await reportByCategory(db, RANGE);
      // Categories with no clicks and no orders may or may not be listed.
      expect(rows.filter((r) => r.clicks > 0 || r.orders > 0)).toEqual([
        { categoryId: kitchen, categoryName: "주방", clicks: 5, orders: 4.75, commission: 4450, conversionRate: 0.95 },
        // P2 row (1 click, nothing attributed) + the unattributed mock-camping-1 order.
        { categoryId: camping, categoryName: "캠핑", clicks: 1, orders: 1, commission: 2670, conversionRate: 1 },
        // P4 is a 디지털 post: its share of the K1 (kitchen product) orders counts for 디지털.
        { categoryId: digital, categoryName: "디지털", clicks: 3, orders: 1.25, commission: 1250, conversionRate: expect.closeTo(0.4167, 4) },
        { categoryId: null, categoryName: UNCATEGORIZED, clicks: 0, orders: 2, commission: 500, conversionRate: null },
      ]);
    });

    it("totals equal the post rows plus the unattributed orders", async () => {
      await seedScenario(db);
      const byPost = await reportByPost(db, RANGE);
      const byCategory = await reportByCategory(db, RANGE);
      const sum = (xs: { orders: number; commission: number; clicks?: number }[], k: "orders" | "commission") =>
        xs.reduce((n, r) => n + r[k], 0);
      expect(sum(byCategory, "orders")).toBeCloseTo(sum(byPost.rows, "orders") + byPost.unattributed.orders, 2);
      expect(Math.abs(sum(byCategory, "commission") - (sum(byPost.rows, "commission") + byPost.unattributed.commission))).toBeLessThanOrEqual(
        byPost.rows.length,
      );
      expect(byCategory.reduce((n, r) => n + r.clicks, 0)).toBe(byPost.rows.reduce((n, r) => n + r.clicks, 0));
    });

    it("sorts by commission desc", async () => {
      await seedScenario(db);
      const rows = await reportByCategory(db, RANGE);
      const commissions = rows.map((r) => r.commission);
      expect(commissions).toEqual([...commissions].sort((a, b) => b - a));
    });

    it("puts posts without a category under 분류 없음", async () => {
      await clearPerformance(db);
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      await db.update(schema.posts).set({ categoryId: null }).where(eq(schema.posts.id, p1));
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 2, { linkId: k1.linkId, postId: p1, at: kst("2026-11-20") });
      await addOrder(db, { date: "2026-11-20", coupangProductId: "mock-kitchen-1", quantity: 1, commission: 300 });
      const rows = await reportByCategory(db, RANGE);
      expect(rows.filter((r) => r.clicks > 0 || r.orders > 0)).toEqual([
        { categoryId: null, categoryName: UNCATEGORIZED, clicks: 2, orders: 1, commission: 300, conversionRate: 0.5 },
      ]);
    });
  });

  describe("dailySeries", () => {
    it("returns one entry per KST date in the range, ascending, with zeros for empty days", async () => {
      await seedScenario(db);
      const series = await dailySeries(db, RANGE);
      expect(series).toHaveLength(14);
      expect(series[0]!.date).toBe("2026-11-14");
      expect(series[13]!.date).toBe("2026-11-27");
      const byDate = Object.fromEntries(series.map((d) => [d.date, d]));
      const zero = (date: string) => ({ date, clicks: 0, orders: 0, commission: 0 });
      expect(byDate["2026-11-14"]).toEqual({ date: "2026-11-14", clicks: 1, orders: 0, commission: 0 });
      expect(byDate["2026-11-15"]).toEqual(zero("2026-11-15"));
      expect(byDate["2026-11-20"]).toEqual({ date: "2026-11-20", clicks: 3, orders: 0, commission: 0 });
      // Clicks without a post count too.
      expect(byDate["2026-11-21"]).toEqual({ date: "2026-11-21", clicks: 3, orders: 4, commission: 4000 });
      expect(byDate["2026-11-22"]).toEqual({ date: "2026-11-22", clicks: 2, orders: 1, commission: 700 });
      expect(byDate["2026-11-23"]).toEqual({ date: "2026-11-23", clicks: 0, orders: 1, commission: 2670 });
      // Orders of unknown products count too.
      expect(byDate["2026-11-24"]).toEqual({ date: "2026-11-24", clicks: 0, orders: 2, commission: 500 });
      expect(byDate["2026-11-25"]).toEqual({ date: "2026-11-25", clicks: 0, orders: 1, commission: 1000 });
      expect(byDate["2026-11-26"]).toEqual({ date: "2026-11-26", clicks: 3, orders: 0, commission: 0 });
      expect(byDate["2026-11-27"]).toEqual(zero("2026-11-27"));
    });

    it("totals equal every click and order in the range", async () => {
      await seedScenario(db);
      const series = await dailySeries(db, RANGE);
      expect(series.reduce((n, d) => n + d.clicks, 0)).toBe(12);
      expect(series.reduce((n, d) => n + d.orders, 0)).toBe(9);
      expect(series.reduce((n, d) => n + d.commission, 0)).toBe(8870);
    });

    it("assigns clicks to KST days (23:59 and 00:00 KST fall on different days)", async () => {
      await seedScenario(db);
      const series = await dailySeries(db, { from: "2026-11-13", to: "2026-11-14" });
      expect(series).toEqual([
        { date: "2026-11-13", clicks: 5, orders: 0, commission: 0 },
        { date: "2026-11-14", clicks: 1, orders: 0, commission: 0 },
      ]);
    });

    it("returns a single entry for a one-day range and crosses month boundaries", async () => {
      await clearPerformance(db);
      expect(await dailySeries(db, { from: "2026-11-27", to: "2026-11-27" })).toEqual([
        { date: "2026-11-27", clicks: 0, orders: 0, commission: 0 },
      ]);
      const dates = (await dailySeries(db, { from: "2026-11-29", to: "2026-12-02" })).map((d) => d.date);
      expect(dates).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    });
  });

  describe("referrerBreakdown", () => {
    it("counts clicks in range by referrer hostname, null as direct/unknown, most clicks first", async () => {
      await seedScenario(db);
      expect(await referrerBreakdown(db, RANGE)).toEqual([
        { source: DIRECT, clicks: 5 },
        { source: "www.google.com", clicks: 4 },
        { source: "search.naver.com", clicks: 3 },
      ]);
    });

    it("excludes clicks outside the range", async () => {
      await seedScenario(db);
      const sources = (await referrerBreakdown(db, RANGE)).map((r) => r.source);
      expect(sources).not.toContain("www.bing.com");
      expect(await referrerBreakdown(db, { from: "2026-11-13", to: "2026-11-13" })).toEqual([{ source: "www.bing.com", clicks: 5 }]);
    });

    it("groups different paths of the same host together", async () => {
      await clearPerformance(db);
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 1, { linkId: k1.linkId, postId: null, at: kst("2026-11-20"), referrer: "https://www.google.com/search" });
      await addClicks(db, 1, { linkId: k1.linkId, postId: null, at: kst("2026-11-20"), referrer: "https://www.google.com/" });
      expect(await referrerBreakdown(db, RANGE)).toEqual([{ source: "www.google.com", clicks: 2 }]);
    });

    it("returns an empty list when there are no clicks", async () => {
      await clearPerformance(db);
      expect(await referrerBreakdown(db, RANGE)).toEqual([]);
    });
  });

  describe("categoryPerformance", () => {
    it("lists every category with commission, clicks and an index relative to the best commission", async () => {
      await seedScenario(db);
      const all = await db.select().from(schema.categories);
      const perf = await categoryPerformance(db, { now: NOW });
      expect(perf.map((c) => c.categoryId).sort((a, b) => a - b)).toEqual(all.map((c) => c.id).sort((a, b) => a - b));
      const by = Object.fromEntries(perf.map((c) => [c.categoryName, c]));
      expect(by["주방"]).toMatchObject({ commission: 4450, clicks: 5, index: 1 });
      expect(by["캠핑"]).toMatchObject({ commission: 2670, clicks: 1 });
      expect(by["캠핑"]!.index).toBeCloseTo(2670 / 4450, 3);
      expect(by["디지털"]).toMatchObject({ commission: 1250, clicks: 3 });
      expect(by["디지털"]!.index).toBeCloseTo(1250 / 4450, 3);
      expect(by["육아"]).toMatchObject({ commission: 0, clicks: 0, index: 0 });
      expect(by["생활"]).toMatchObject({ commission: 0, clicks: 0, index: 0 });
      for (const c of perf) {
        expect(c.index).toBeGreaterThanOrEqual(0);
        expect(c.index).toBeLessThanOrEqual(1);
      }
    });

    it("ignores unattributed orders of unknown products (no 분류 없음 entry)", async () => {
      await seedScenario(db);
      const perf = await categoryPerformance(db, { now: NOW });
      expect(perf.every((c) => c.categoryId !== null)).toBe(true);
      expect(perf.map((c) => c.categoryName)).not.toContain(UNCATEGORIZED);
    });

    it("falls back to clicks when no category has commission", async () => {
      await seedScenario(db);
      await db.delete(schema.reportOrders);
      const by = Object.fromEntries((await categoryPerformance(db, { now: NOW })).map((c) => [c.categoryName, c]));
      expect(by["주방"]!.index).toBe(1);
      expect(by["디지털"]!.index).toBeCloseTo(3 / 5, 3);
      expect(by["캠핑"]!.index).toBeCloseTo(1 / 5, 3);
      expect(by["육아"]!.index).toBe(0);
    });

    it("gives every category index 0 when there are no clicks and no commission", async () => {
      await clearPerformance(db);
      const perf = await categoryPerformance(db, { now: NOW });
      expect(perf.length).toBe(5);
      for (const c of perf) expect(c).toMatchObject({ commission: 0, clicks: 0, index: 0 });
    });

    it("uses the last `days` KST days only", async () => {
      await seedScenario(db);
      // 11-25..11-27: clicks D1/P4 x2 and C2/P2 x1 on 11-26; the 11-25 K1 order has no K1 clicks in that window,
      // so it is unattributed and counted for the product's category (주방).
      const by = Object.fromEntries((await categoryPerformance(db, { now: NOW, days: 3 })).map((c) => [c.categoryName, c]));
      expect(by["주방"]).toMatchObject({ commission: 1000, index: 1 });
      expect(by["디지털"]).toMatchObject({ commission: 0, clicks: 2, index: 0 });
      expect(by["캠핑"]).toMatchObject({ commission: 0, clicks: 1, index: 0 });
    });

    it("ignores data older than 14 days by default", async () => {
      await clearPerformance(db);
      const c1 = await productAndLink(db, "mock-camping-1");
      const p2 = await postIdBySlug(db, "winter-camping-guide");
      await addClicks(db, 10, { linkId: c1.linkId, postId: p2, at: kst("2026-11-13") });
      await addOrder(db, { date: "2026-11-13", coupangProductId: "mock-camping-1", quantity: 5, commission: 9000 });
      for (const c of await categoryPerformance(db, { now: NOW })) expect(c).toMatchObject({ commission: 0, clicks: 0, index: 0 });
    });
  });

  describe("rescoreTopics", () => {
    async function insertTopic(v: { keyword: string; categorySlug: string | null; base: number; status?: "pending" | "approved" | "held" | "rejected" }) {
      const categoryId = v.categorySlug ? await categoryIdBySlug(db, v.categorySlug) : null;
      const [row] = await db
        .insert(schema.topics)
        .values({
          title: `${v.keyword} 고르는 법`,
          keyword: v.keyword,
          categoryId,
          source: "season",
          status: v.status ?? "pending",
          score: v.base,
          baseScore: v.base,
        })
        .returning({ id: schema.topics.id });
      return row!.id;
    }

    async function topic(id: number) {
      const [t] = await db.select().from(schema.topics).where(eq(schema.topics.id, id));
      return t!;
    }

    it("KEY: with the same base score, the topic of the better-performing category ranks higher", async () => {
      await clearPerformance(db);
      const a = await insertTopic({ keyword: "테스트 주방 키워드", categorySlug: "kitchen", base: 0.5 });
      const b = await insertTopic({ keyword: "테스트 생활 키워드", categorySlug: "living", base: 0.5 });
      const p1 = await postIdBySlug(db, "air-fryer-guide");
      const k1 = await productAndLink(db, "mock-kitchen-1");
      await addClicks(db, 4, { linkId: k1.linkId, postId: p1, at: kst("2026-11-25") });
      await addOrder(db, { date: "2026-11-25", coupangProductId: "mock-kitchen-1", quantity: 2, commission: 3000 });

      await rescoreTopics(db, { now: NOW });

      const ta = await topic(a);
      const tb = await topic(b);
      expect(ta.score).toBeGreaterThan(tb.score);
      expect(ta.score).toBeCloseTo(0.8, 4);
      expect(tb.score).toBeCloseTo(0.5, 4);
      const pending = await listTopics(db, { status: "pending" });
      const order = pending.map((t) => t.id);
      expect(order.indexOf(a)).toBeLessThan(order.indexOf(b));
    });

    it("sets score = min(1, base_score + 0.3 × category index), rounded to 4 decimals", async () => {
      await seedScenario(db);
      const kitchen = await insertTopic({ keyword: "테스트 주방", categorySlug: "kitchen", base: 0.5 });
      const camping = await insertTopic({ keyword: "테스트 캠핑", categorySlug: "camping", base: 0.5 });
      const living = await insertTopic({ keyword: "테스트 생활", categorySlug: "living", base: 0.5 });
      const none = await insertTopic({ keyword: "테스트 분류 없음", categorySlug: null, base: 0.5 });
      const capped = await insertTopic({ keyword: "테스트 주방 상한", categorySlug: "kitchen", base: 0.9 });

      await rescoreTopics(db, { now: NOW });

      expect((await topic(kitchen)).score).toBeCloseTo(0.8, 4);
      expect((await topic(camping)).score).toBeCloseTo(0.5 + 0.3 * (2670 / 4450), 3);
      expect((await topic(living)).score).toBeCloseTo(0.5, 4);
      expect((await topic(none)).score).toBeCloseTo(0.5, 4);
      expect((await topic(capped)).score).toBeCloseTo(1, 4);
      for (const id of [kitchen, camping, living, none, capped]) {
        const t = await topic(id);
        expect(Math.abs(t.score * 10_000 - Math.round(t.score * 10_000))).toBeLessThan(0.01);
        expect(t.baseScore).toBeCloseTo(id === capped ? 0.9 : 0.5, 4);
      }
    });

    it("explains the score in Korean in score_reason", async () => {
      await seedScenario(db);
      const kitchen = await insertTopic({ keyword: "테스트 주방", categorySlug: "kitchen", base: 0.5 });
      const living = await insertTopic({ keyword: "테스트 생활", categorySlug: "living", base: 0.5 });
      const none = await insertTopic({ keyword: "테스트 분류 없음", categorySlug: null, base: 0.5 });
      await rescoreTopics(db, { now: NOW });
      const reason = (await topic(kitchen)).scoreReason ?? "";
      expect(reason).toContain("카테고리 성과");
      expect(reason).toContain("+0.30");
      expect((await topic(living)).scoreReason ?? "").toContain("성과 데이터 없음");
      expect((await topic(none)).scoreReason ?? "").toContain("성과 데이터 없음");
    });

    it("accepts a custom weight", async () => {
      await seedScenario(db);
      const kitchen = await insertTopic({ keyword: "테스트 주방", categorySlug: "kitchen", base: 0.5 });
      await rescoreTopics(db, { now: NOW, weight: 0.1 });
      const t = await topic(kitchen);
      expect(t.score).toBeCloseTo(0.6, 4);
      expect(t.scoreReason ?? "").toContain("+0.10");
    });

    it("updates pending topics only and returns how many it updated", async () => {
      await seedScenario(db);
      const approved = await insertTopic({ keyword: "테스트 승인", categorySlug: "kitchen", base: 0.2, status: "approved" });
      const held = await insertTopic({ keyword: "테스트 보류", categorySlug: "kitchen", base: 0.2, status: "held" });
      const rejected = await insertTopic({ keyword: "테스트 제외", categorySlug: "kitchen", base: 0.2, status: "rejected" });
      await insertTopic({ keyword: "테스트 대기", categorySlug: "kitchen", base: 0.2 });
      const others = await db
        .select()
        .from(schema.topics)
        .where(inArray(schema.topics.status, ["approved", "held", "rejected"]));
      const pendingCount = (await db.select().from(schema.topics).where(eq(schema.topics.status, "pending"))).length;

      const result = await rescoreTopics(db, { now: NOW });

      expect(result).toEqual({ updated: pendingCount });
      for (const id of [approved, held, rejected]) {
        const t = await topic(id);
        expect(t.score).toBeCloseTo(0.2, 4);
        expect(t.scoreReason).toBeNull();
      }
      const after = await db
        .select()
        .from(schema.topics)
        .where(inArray(schema.topics.status, ["approved", "held", "rejected"]));
      expect(after.sort((x, y) => x.id - y.id)).toEqual(others.sort((x, y) => x.id - y.id));
    });

    it("is idempotent: running twice gives the same scores", async () => {
      await seedScenario(db);
      await insertTopic({ keyword: "테스트 주방", categorySlug: "kitchen", base: 0.5 });
      await insertTopic({ keyword: "테스트 캠핑", categorySlug: "camping", base: 0.5 });
      const pending = () =>
        db
          .select({ id: schema.topics.id, score: schema.topics.score, reason: schema.topics.scoreReason })
          .from(schema.topics)
          .where(eq(schema.topics.status, "pending"));
      await rescoreTopics(db, { now: NOW });
      const first = (await pending()).sort((a, b) => a.id - b.id);
      await rescoreTopics(db, { now: NOW });
      expect((await pending()).sort((a, b) => a.id - b.id)).toEqual(first);
    });

    it("drops the bonus again when the category stops performing", async () => {
      await seedScenario(db);
      const kitchen = await insertTopic({ keyword: "테스트 주방", categorySlug: "kitchen", base: 0.5 });
      await rescoreTopics(db, { now: NOW });
      expect((await topic(kitchen)).score).toBeCloseTo(0.8, 4);
      await clearPerformance(db);
      await rescoreTopics(db, { now: NOW });
      expect((await topic(kitchen)).score).toBeCloseTo(0.5, 4);
      expect((await topic(kitchen)).scoreReason ?? "").toContain("성과 데이터 없음");
    });
  });

  describe("seed demo performance data (completion criterion with fake reports)", () => {
    it("makes 주방 the best category (index 1) and every other category < 1", async () => {
      await seed(db, { now: NOW });
      const perf = await categoryPerformance(db, { now: NOW });
      expect(perf).toHaveLength(5);
      const kitchen = await categoryIdBySlug(db, "kitchen");
      for (const c of perf) {
        if (c.categoryId === kitchen) {
          expect(c.index).toBe(1);
          expect(c.commission).toBeGreaterThan(0);
        } else {
          expect(c.index).toBeLessThan(1);
        }
      }
    });

    it("produces non-empty tables, a 14-day series and a referrer breakdown", async () => {
      await seed(db, { now: NOW });
      const range = defaultRange(NOW);
      const byPost = await reportByPost(db, range);
      const air = byPost.rows.find((r) => r.slug === "air-fryer-guide");
      expect(air).toBeDefined();
      expect(air!.clicks).toBeGreaterThan(0);
      expect(air!.commission).toBeGreaterThan(0);
      expect(byPost.rows[0]!.slug).toBe("air-fryer-guide");

      const series = await dailySeries(db, range);
      expect(series).toHaveLength(14);
      expect(series.some((d) => d.clicks > 0)).toBe(true);
      expect(series.some((d) => d.commission > 0)).toBe(true);

      const sources = (await referrerBreakdown(db, range)).map((r) => r.source);
      expect(sources).toContain(DIRECT);
      expect(sources).toContain("www.google.com");
      expect(sources).toContain("search.naver.com");
    });

    it("after rescoreTopics, the 주방 pending topic has the highest score among pending topics", async () => {
      await seed(db, { now: NOW });
      await rescoreTopics(db, { now: NOW });
      const kitchen = await categoryIdBySlug(db, "kitchen");
      const pending = await db.select().from(schema.topics).where(eq(schema.topics.status, "pending"));
      expect(pending.some((t) => t.categoryId === kitchen)).toBe(true);
      const top = Math.max(...pending.map((t) => t.score));
      const best = pending.filter((t) => t.score === top);
      expect(best.every((t) => t.categoryId === kitchen)).toBe(true);
      const listed = await listTopics(db, { status: "pending" });
      expect(listed[0]!.categoryName).toBe("주방");
    });

    it("keeps clicks without a post (camping link) out of post rows but in the daily series", async () => {
      await seed(db, { now: NOW });
      const camping = await categoryIdBySlug(db, "camping");
      const nullPostClicks = await db
        .select({ id: schema.clicks.id })
        .from(schema.clicks)
        .innerJoin(schema.links, eq(schema.links.id, schema.clicks.linkId))
        .innerJoin(schema.products, eq(schema.products.id, schema.links.productId))
        .where(and(eq(schema.products.categoryId, camping), isNull(schema.clicks.postId)));
      expect(nullPostClicks.length).toBeGreaterThan(0);
      const range = defaultRange(NOW);
      const total = (await dailySeries(db, range)).reduce((n, d) => n + d.clicks, 0);
      const postClicks = (await reportByPost(db, range)).rows.reduce((n, r) => n + r.clicks, 0);
      expect(total).toBeGreaterThan(postClicks);
    });
  });
});
