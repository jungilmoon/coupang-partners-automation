import { PGlite } from "@electric-sql/pglite";
import { schema, type PostStatus } from "@repo/db";
import { eq, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import {
  createTopic,
  dashboardSummary,
  listPostsByStatus,
  listProducts,
  listReviewQueue,
  listTopics,
  listTopicDays,
  groupTopicsByDay,
  pagePostsByStatus,
  searchProducts,
  setTopicStatus,
  setTriedByMe,
} from "./admin-queries";
import * as contentIndex from "./index";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

// 2026-11-27T03:00Z is 2026-11-27 12:00 KST. Seed price basis date 2026-11-25.
const NOW = new Date("2026-11-27T03:00:00Z");

async function postBySlug(db: TestDb, slug: string) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  return post!;
}

let n = 0;
async function insertPost(
  db: TestDb,
  values: { status: PostStatus; scheduledAt?: Date | null; publishedAt?: Date | null; title?: string },
) {
  n += 1;
  const [row] = await db
    .insert(schema.posts)
    .values({
      type: "guide",
      slug: `extra-post-${n}`,
      title: values.title ?? `추가 글 ${n}`,
      bodyJson: {},
      status: values.status,
      scheduledAt: values.scheduledAt ?? null,
      publishedAt: values.publishedAt ?? null,
      priceBasisDate: "2026-11-25",
    })
    .returning({ id: schema.posts.id });
  return row!.id;
}

describe("admin queries", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db);
    // Step 8 seed adds demo performance data and one extra pending topic per category.
    // These tests were written against the original 5 seed topics and an empty click/report history.
    await db.delete(schema.clicks);
    await db.delete(schema.reportOrders);
    await db.delete(schema.reportDaily);
    await db.delete(schema.topics).where(gt(schema.topics.id, 5));
  });

  it("are exported from the package index", () => {
    expect(contentIndex.listReviewQueue).toBe(listReviewQueue);
    expect(contentIndex.listPostsByStatus).toBe(listPostsByStatus);
    expect(contentIndex.listTopics).toBe(listTopics);
    expect(contentIndex.setTopicStatus).toBe(setTopicStatus);
    expect(contentIndex.createTopic).toBe(createTopic);
    expect(contentIndex.listProducts).toBe(listProducts);
    expect(contentIndex.setTriedByMe).toBe(setTriedByMe);
    expect(contentIndex.dashboardSummary).toBe(dashboardSummary);
  });

  describe("listReviewQueue", () => {
    it("lists draft and in_review posts newest first with their check badges", async () => {
      const draft = await postBySlug(db, "wireless-earbuds-guide");
      const review = await postBySlug(db, "winter-camping-guide");
      await db.update(schema.posts).set({ updatedAt: new Date("2026-11-26T01:00:00Z") }).where(eq(schema.posts.id, draft.id));
      await db.update(schema.posts).set({ updatedAt: new Date("2026-11-26T02:00:00Z") }).where(eq(schema.posts.id, review.id));

      const queue = await listReviewQueue(db, { now: NOW });
      expect(queue.map((q) => q.id)).toEqual([review.id, draft.id]);
      expect(queue[0]).toEqual({
        id: review.id,
        title: review.title,
        status: "in_review",
        updatedAt: new Date("2026-11-26T02:00:00Z"),
        passed: false,
        failedChecks: ["numbers"],
        formatError: false,
        sampleReviewAt: null,
      });
      expect(queue[1]).toEqual({
        id: draft.id,
        title: draft.title,
        status: "draft",
        updatedAt: new Date("2026-11-26T01:00:00Z"),
        passed: true,
        failedChecks: [],
        formatError: false,
        sampleReviewAt: null,
      });
      // Step 15: a draft held for a sample review comes first.
      await db.update(schema.posts).set({ sampleReviewAt: NOW }).where(eq(schema.posts.id, draft.id));
      expect((await listReviewQueue(db, { now: NOW })).map((q) => q.id)).toEqual([draft.id, review.id]);
    });

    it("excludes published, scheduled, needs_update and unpublished posts", async () => {
      for (const status of ["scheduled", "published", "needs_update", "unpublished"] as const) {
        await insertPost(db, { status });
      }
      const queue = await listReviewQueue(db, { now: NOW });
      expect(queue).toHaveLength(2);
      expect(queue.every((q) => q.status === "draft" || q.status === "in_review")).toBe(true);
    });

    it("flags a post whose body is not a valid draft as formatError and not passed", async () => {
      const id = await insertPost(db, { status: "draft" });
      const item = (await listReviewQueue(db, { now: NOW })).find((q) => q.id === id)!;
      expect(item).toMatchObject({ formatError: true, passed: false, failedChecks: [] });
    });

    it("uses now for the price basis check", async () => {
      const queue = await listReviewQueue(db, { now: new Date("2026-12-10T03:00:00Z") });
      const draft = queue.find((q) => q.status === "draft")!;
      expect(draft.passed).toBe(false);
      expect(draft.failedChecks).toContain("price_basis");
    });
  });

  describe("listPostsByStatus", () => {
    it("filters by status", async () => {
      const published = await postBySlug(db, "air-fryer-guide");
      expect(await listPostsByStatus(db, ["published"])).toEqual([
        {
          id: published.id,
          title: published.title,
          slug: "air-fryer-guide",
          status: "published",
          scheduledAt: null,
          publishedAt: published.publishedAt,
        },
      ]);
      expect(await listPostsByStatus(db, ["needs_update"])).toEqual([]);
    });

    it("orders by coalesce(scheduled_at, published_at) desc with undated posts last, then id desc", async () => {
      const published = await postBySlug(db, "air-fryer-guide"); // published 2026-11-25 10:00 KST
      const late = await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-29T01:00:00Z") });
      const mid = await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-28T01:00:00Z") });
      const undatedA = await insertPost(db, { status: "unpublished" });
      const undatedB = await insertPost(db, { status: "unpublished" });
      const rows = await listPostsByStatus(db, ["scheduled", "published", "unpublished"]);
      expect(rows.map((r) => r.id)).toEqual([late, mid, published.id, undatedB, undatedA]);
    });
  });

  describe("pagePostsByStatus", () => {
    async function addPublished(count: number) {
      const ids: number[] = [];
      for (let i = 0; i < count; i++) {
        ids.push(await insertPost(db, { status: "published", publishedAt: new Date(Date.UTC(2026, 10, 1, i)) }));
      }
      return ids;
    }

    it("returns 20 per page by default, in listPostsByStatus order, with totals", async () => {
      await addPublished(24); // + 1 seed post = 25 published
      const all = await listPostsByStatus(db, ["published"]);
      const p1 = await pagePostsByStatus(db, ["published"], {});
      expect(p1).toMatchObject({ total: 25, page: 1, pageCount: 2, pageSize: 20 });
      expect(p1.items.map((p) => p.id)).toEqual(all.slice(0, 20).map((p) => p.id));
      const p2 = await pagePostsByStatus(db, ["published"], { page: 2 });
      expect(p2.items.map((p) => p.id)).toEqual(all.slice(20).map((p) => p.id));
    });

    it("accepts page sizes 20, 50 and 100 and falls back to 20 for anything else", async () => {
      await addPublished(54);
      expect(await pagePostsByStatus(db, ["published"], { pageSize: 50 })).toMatchObject({ pageSize: 50, pageCount: 2 });
      expect((await pagePostsByStatus(db, ["published"], { pageSize: 50 })).items).toHaveLength(50);
      expect(await pagePostsByStatus(db, ["published"], { pageSize: 100 })).toMatchObject({ pageSize: 100, pageCount: 1 });
      for (const bad of [7, 0, -20, 1000, Number.NaN]) {
        expect((await pagePostsByStatus(db, ["published"], { pageSize: bad })).pageSize).toBe(20);
      }
    });

    it("clamps the page and handles an empty status list", async () => {
      expect((await pagePostsByStatus(db, ["published"], { page: 9 })).page).toBe(1);
      expect((await pagePostsByStatus(db, ["published"], { page: -1 })).page).toBe(1);
      expect(await pagePostsByStatus(db, [], {})).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
    });

    it("is exported from the package index", () => {
      expect(contentIndex.pagePostsByStatus).toBe(pagePostsByStatus);
      expect(contentIndex.PAGE_SIZE_OPTIONS).toEqual([20, 50, 100]);
    });
  });

  describe("topics", () => {
    it("lists topics with their category name, highest score first", async () => {
      const topics = await listTopics(db, {});
      expect(topics).toHaveLength(5);
      expect(topics.map((t) => t.score)).toEqual([0.82, 0.77, 0.71, 0.64, 0.4].map((s) => expect.closeTo(s, 5)));
      expect(topics[0]).toMatchObject({ title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryName: "주방", status: "approved", source: "best" });
    });

    it("filters by status", async () => {
      const approved = await listTopics(db, { status: "approved" });
      expect(approved.map((t) => t.title)).toEqual(["에어프라이어 고르는 법", "동계 캠핑 준비물", "무선 이어폰 고르는 법"]);
      expect((await listTopics(db, { status: "held" })).map((t) => t.title)).toEqual(["휴대용 유모차 비교"]);
    });

    // 2026-12-20: the operator manages topics by the day they were made (KST).
    it("filters by the KST day a topic was made and lists those days", async () => {
      const all = await listTopics(db, {});
      const [a, b, c] = all;
      await db.update(schema.topics).set({ createdAt: new Date("2026-12-01T03:00:00Z") });
      // 12-19 23:30 KST and 12-20 00:10 KST are different days; 12-20 23:59 KST is still the 20th.
      await db.update(schema.topics).set({ createdAt: new Date("2026-12-19T14:30:00Z") }).where(eq(schema.topics.id, a!.id));
      await db.update(schema.topics).set({ createdAt: new Date("2026-12-19T15:10:00Z") }).where(eq(schema.topics.id, b!.id));
      await db.update(schema.topics).set({ createdAt: new Date("2026-12-20T14:59:00Z") }).where(eq(schema.topics.id, c!.id));
      expect((await listTopics(db, { date: "2026-12-20" })).map((t) => t.id).sort()).toEqual([b!.id, c!.id].sort());
      expect((await listTopics(db, { date: "2026-12-19" })).map((t) => t.id)).toEqual([a!.id]);
      expect((await listTopics(db, { date: "2026-12-20", status: "approved" })).every((t) => t.status === "approved")).toBe(true);
      // A malformed date is ignored.
      expect(await listTopics(db, { date: "12/20" })).toHaveLength(all.length);

      const days = await listTopicDays(db, {});
      expect(days.slice(0, 2)).toEqual([
        { date: "2026-12-20", count: 2 },
        { date: "2026-12-19", count: 1 },
      ]);
      expect(days.reduce((n, d) => n + d.count, 0)).toBe(all.length);
    });

    it("groups topics by KST day, newest day first, keeping each day's order", async () => {
      const t = (id: number, iso: string) => ({ id, createdAt: new Date(iso) });
      const groups = groupTopicsByDay([t(1, "2026-12-19T14:30:00Z"), t(2, "2026-12-20T01:00:00Z"), t(3, "2026-12-19T15:10:00Z")]);
      expect(groups.map((g) => [g.date, g.topics.map((x) => x.id)])).toEqual([
        ["2026-12-20", [2, 3]],
        ["2026-12-19", [1]],
      ]);
    });

    it("setTopicStatus approves, holds and rejects", async () => {
      const [pending] = await listTopics(db, { status: "pending" });
      for (const status of ["approved", "held", "rejected", "pending"] as const) {
        await setTopicStatus(db, pending!.id, status);
        const [row] = await db.select().from(schema.topics).where(eq(schema.topics.id, pending!.id));
        expect(row!.status).toBe(status);
      }
    });

    it("createTopic adds a manual pending topic and returns its id", async () => {
      const id = await createTopic(db, { title: "전기요 고르는 법", keyword: "전기요", categoryId: 5 });
      expect(typeof id).toBe("number");
      const [row] = await db.select().from(schema.topics).where(eq(schema.topics.id, id));
      expect(row).toMatchObject({ title: "전기요 고르는 법", keyword: "전기요", categoryId: 5, source: "manual", status: "pending" });
      expect((await listTopics(db, {})).find((t) => t.id === id)).toMatchObject({ categoryName: "생활" });
    });

    it("createTopic sets base_score equal to score (0) and no score_reason", async () => {
      const id = await createTopic(db, { title: "온수매트 고르는 법", keyword: "온수매트", categoryId: 5 });
      const [row] = await db.select().from(schema.topics).where(eq(schema.topics.id, id));
      expect(row).toMatchObject({ score: 0, baseScore: 0, scoreReason: null });
    });

    it("createTopic rejects an empty title or keyword", async () => {
      await expect(createTopic(db, { title: "", keyword: "전기요", categoryId: 5 })).rejects.toThrow();
      await expect(createTopic(db, { title: "전기요 고르는 법", keyword: "", categoryId: 5 })).rejects.toThrow();
      await expect(createTopic(db, { title: "   ", keyword: "전기요", categoryId: 5 })).rejects.toThrow();
      expect(await listTopics(db, {})).toHaveLength(5);
    });
  });

  describe("products", () => {
    it("lists every product with its category name and price history", async () => {
      const products = await listProducts(db, {});
      expect(products).toHaveLength(30);
      const first = products.find((p) => p.name === "에어프라이어 5L")!;
      expect(first).toMatchObject({ categoryName: "주방", price: 15000, triedByMe: true, isAvailable: true });
      expect(first.prices).toEqual([{ price: 15000, checkedAt: new Date("2026-11-25T00:00:00Z") }]);
    });

    it("reports each product's source and its own link count", async () => {
      const [product] = await db.select().from(schema.products).where(eq(schema.products.name, "전기포트 1.7L"));
      const before = await db.select().from(schema.links).where(eq(schema.links.productId, product!.id));
      await db.insert(schema.links).values([
        { productId: product!.id, deeplinkUrl: "https://link.coupang.com/a/extra1", subId: "manual" },
        { productId: product!.id, deeplinkUrl: "https://link.coupang.com/a/extra2", subId: "manual" },
      ]);
      const products = await listProducts(db, {});
      const p = products.find((x) => x.id === product!.id)!;
      expect(p.source).toBe("api");
      expect(p.linkCount).toBe(before.length + 2);
      const others = products.filter((x) => x.id !== product!.id);
      for (const o of others) {
        const own = await db.select().from(schema.links).where(eq(schema.links.productId, o.id));
        expect(o.linkCount).toBe(own.length);
      }
    });

    it("filters by category", async () => {
      const products = await listProducts(db, { categoryId: 1 });
      expect(products).toHaveLength(6);
      expect(products.every((p) => p.categoryName === "주방")).toBe(true);
    });

    it("returns at most the 5 newest prices, newest first", async () => {
      const [product] = await db.select().from(schema.products).where(eq(schema.products.name, "전기포트 1.7L"));
      for (let d = 1; d <= 6; d++) {
        await db.insert(schema.productPrices).values({
          productId: product!.id,
          price: 30000 + d * 100,
          checkedAt: new Date(`2026-11-${String(10 + d).padStart(2, "0")}T00:00:00Z`),
        });
      }
      const p = (await listProducts(db, { categoryId: product!.categoryId! })).find((x) => x.id === product!.id)!;
      expect(p.prices).toHaveLength(5);
      expect(p.prices[0]!.checkedAt).toEqual(new Date("2026-11-25T00:00:00Z")); // seed row is newest
      expect(p.prices.slice(1).map((x) => x.price)).toEqual([30600, 30500, 30400, 30300]);
    });

    describe("searchProducts", () => {
      it("returns 20 products per page, newest first, with the total count", async () => {
        const page1 = await searchProducts(db, {});
        expect(page1).toMatchObject({ total: 30, page: 1, pageCount: 2, pageSize: 20 });
        expect(page1.items).toHaveLength(20);
        const ids = page1.items.map((p) => p.id);
        expect(ids).toEqual([...ids].sort((a, b) => b - a));

        const page2 = await searchProducts(db, { page: 2 });
        expect(page2.items).toHaveLength(10);
        expect(page2.items.every((p) => !ids.includes(p.id))).toBe(true);
        expect(Math.min(...ids)).toBeGreaterThan(Math.max(...page2.items.map((p) => p.id)));
      });

      it("clamps an out-of-range or invalid page", async () => {
        expect((await searchProducts(db, { page: 99 })).page).toBe(2);
        expect((await searchProducts(db, { page: 0 })).page).toBe(1);
        expect((await searchProducts(db, { page: Number.NaN })).page).toBe(1);
      });

      it("searches product names case-insensitively and keeps price history", async () => {
        const res = await searchProducts(db, { query: "  에어프라이어 " });
        expect(res.total).toBe(1);
        expect(res.items[0]).toMatchObject({ name: "에어프라이어 5L", categoryName: "주방" });
        expect(res.items[0]!.prices).toHaveLength(1);
        expect((await searchProducts(db, { query: "5l" })).items.map((p) => p.name)).toContain("에어프라이어 5L");
      });

      it("treats % and _ as plain characters", async () => {
        expect((await searchProducts(db, { query: "%" })).total).toBe(0);
        expect((await searchProducts(db, { query: "_" })).total).toBe(0);
      });

      it("returns an empty first page when nothing matches", async () => {
        expect(await searchProducts(db, { query: "없는상품" })).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
      });

      it("is exported from the package index", () => {
        expect(contentIndex.searchProducts).toBe(searchProducts);
      });
    });

    it("setTriedByMe toggles the flag", async () => {
      const [product] = await db.select().from(schema.products).where(eq(schema.products.name, "전기포트 1.7L"));
      await setTriedByMe(db, product!.id, true);
      expect((await db.select().from(schema.products).where(eq(schema.products.id, product!.id)))[0]!.triedByMe).toBe(true);
      await setTriedByMe(db, product!.id, false);
      expect((await db.select().from(schema.products).where(eq(schema.products.id, product!.id)))[0]!.triedByMe).toBe(false);
    });
  });

  describe("dashboardSummary", () => {
    it("summarises the seed: two posts waiting for review and nothing else", async () => {
      expect(await dashboardSummary(db, { now: NOW })).toEqual({
        reviewQueue: 2,
        scheduledToday: 0,
        yesterday: { clicks: 0, orders: 0, commission: 0 },
        coupangCallsLastHour: 0,
        failedJobs24h: 0,
      });
    });

    it("counts today's scheduled posts by KST date", async () => {
      await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-27T01:00:00Z") }); // today 10:00 KST
      await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-26T15:30:00Z") }); // today 00:30 KST
      await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-27T15:30:00Z") }); // tomorrow 00:30 KST
      await insertPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-28T01:00:00Z") }); // tomorrow
      await insertPost(db, { status: "draft", scheduledAt: new Date("2026-11-27T01:00:00Z") }); // not scheduled
      expect((await dashboardSummary(db, { now: NOW })).scheduledToday).toBe(2);
    });

    it("sums yesterday's (KST) report rows across sub ids", async () => {
      await db.insert(schema.reportDaily).values([
        { date: "2026-11-26", subId: "guide", clicks: 10, orders: 2, cancels: 0, commission: 1500 },
        { date: "2026-11-26", subId: "shorts", clicks: 5, orders: 1, cancels: 1, commission: 700 },
        { date: "2026-11-25", subId: "guide", clicks: 99, orders: 9, cancels: 0, commission: 9999 },
        { date: "2026-11-27", subId: "guide", clicks: 77, orders: 7, cancels: 0, commission: 7777 },
      ]);
      expect((await dashboardSummary(db, { now: NOW })).yesterday).toEqual({ clicks: 15, orders: 3, commission: 2200 });
    });

    it("uses the KST calendar for yesterday just after midnight KST", async () => {
      // 2026-11-26T15:30Z is 2026-11-27 00:30 KST, so yesterday is 2026-11-26.
      await db.insert(schema.reportDaily).values([
        { date: "2026-11-26", subId: "guide", clicks: 4, orders: 1, cancels: 0, commission: 100 },
        { date: "2026-11-25", subId: "guide", clicks: 8, orders: 2, cancels: 0, commission: 200 },
      ]);
      const s = await dashboardSummary(db, { now: new Date("2026-11-26T15:30:00Z") });
      expect(s.yesterday).toEqual({ clicks: 4, orders: 1, commission: 100 });
    });

    it("counts real Coupang calls in the last hour only, excluding mock calls", async () => {
      const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
      await db.insert(schema.apiUsage).values([
        { provider: "coupang", endpoint: "search", calledAt: minutesAgo(5), status: "ok" },
        { provider: "coupang", endpoint: "search", calledAt: minutesAgo(30), status: "sent" },
        { provider: "coupang", endpoint: "deeplink", calledAt: minutesAgo(59), status: "error" },
        { provider: "coupang", endpoint: "search", calledAt: minutesAgo(61), status: "ok" },
        { provider: "coupang-mock", endpoint: "search", calledAt: minutesAgo(1), status: "ok" },
        { provider: "anthropic", endpoint: "messages", calledAt: minutesAgo(1), status: "ok" },
      ]);
      expect((await dashboardSummary(db, { now: NOW })).coupangCallsLastHour).toBe(3);
    });

    it("counts failed jobs started in the last 24 hours", async () => {
      const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
      await db.insert(schema.jobs).values([
        { name: "draft", startedAt: hoursAgo(1), finishedAt: hoursAgo(1), status: "failed", error: "x" },
        { name: "price", startedAt: hoursAgo(23), finishedAt: hoursAgo(23), status: "failed", error: "y" },
        { name: "price", startedAt: hoursAgo(25), finishedAt: hoursAgo(25), status: "failed", error: "old" },
        { name: "draft", startedAt: hoursAgo(2), finishedAt: hoursAgo(2), status: "succeeded" },
        { name: "draft", startedAt: hoursAgo(1), status: "running" },
      ]);
      expect((await dashboardSummary(db, { now: NOW })).failedJobs24h).toBe(2);
    });

    it("counts draft and in_review posts in the review queue", async () => {
      await insertPost(db, { status: "draft" });
      await insertPost(db, { status: "in_review" });
      await insertPost(db, { status: "needs_update" });
      expect((await dashboardSummary(db, { now: NOW })).reviewQueue).toBe(4);
    });
  });
});
