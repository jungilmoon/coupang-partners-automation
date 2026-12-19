import { PGlite } from "@electric-sql/pglite";
import { schema, type PostStatus } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import type { GuideDraft } from "./draft-schema";
import * as contentIndex from "./index";
import {
  getCategoryPage,
  getPublishedPost,
  listCategories,
  listForSitemap,
  listPublishedPosts,
  pageGuides,
  searchPublished,
  GUIDE_PAGE_SIZES,
} from "./public-site";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const PUBLISHED_SLUG = "air-fryer-guide"; // post 1, kitchen, published 2026-11-25 10:00 KST
const IN_REVIEW_SLUG = "winter-camping-guide"; // post 2, camping
const DRAFT_SLUG = "wireless-earbuds-guide"; // post 3, digital

async function postBySlug(db: TestDb, slug: string) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  if (!post) throw new Error(`no post ${slug}`);
  return post;
}

async function setStatus(db: TestDb, slug: string, status: PostStatus, publishedAt?: Date) {
  await db
    .update(schema.posts)
    .set({ status, ...(publishedAt ? { publishedAt } : {}) })
    .where(eq(schema.posts.slug, slug));
}

async function productByName(db: TestDb, name: string) {
  const [p] = await db.select().from(schema.products).where(eq(schema.products.name, name));
  if (!p) throw new Error(`no product ${name}`);
  return p;
}

describe("public-site", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db);
  });

  it("is exported from the package index", () => {
    expect(contentIndex.getPublishedPost).toBe(getPublishedPost);
    expect(contentIndex.listPublishedPosts).toBe(listPublishedPosts);
    expect(contentIndex.listCategories).toBe(listCategories);
    expect(contentIndex.getCategoryPage).toBe(getCategoryPage);
    expect(contentIndex.searchPublished).toBe(searchPublished);
    expect(contentIndex.listForSitemap).toBe(listForSitemap);
  });

  describe("getPublishedPost", () => {
    it("returns the published seed guide with DB facts, body text and products in body order", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const body = row.bodyJson as GuideDraft;
      const post = (await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" }))!;
      expect(post).not.toBeNull();

      expect(post.id).toBe(row.id);
      expect(post.slug).toBe(PUBLISHED_SLUG);
      expect(post.type).toBe("guide");
      expect(post.title).toBe(row.title);
      expect(post.summary).toBe(body.summary);
      expect(post.criteria).toEqual(body.criteria);
      expect(post.faq).toEqual(body.faq);
      expect(post.publishedAt).toBeInstanceOf(Date);
      expect(post.publishedAt.toISOString()).toBe("2026-11-25T01:00:00.000Z");
      expect(post.updatedAt).toBeInstanceOf(Date);
      expect(post.priceBasisDate).toBe("2026-11-25");
      expect(post.category).toEqual({ slug: "kitchen", name: "주방" });

      expect(post.products.map((p) => p.productId)).toEqual(body.products.map((p) => p.productId));
      const dbProducts = await db.select().from(schema.products);
      const links = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, row.id));
      for (const [i, p] of post.products.entries()) {
        const dbp = dbProducts.find((x) => x.id === p.productId)!;
        const bp = body.products[i]!;
        expect(p).toEqual({
          productId: dbp.id,
          name: dbp.name,
          price: dbp.price,
          imageUrl: null,
          isRocket: dbp.isRocket,
          isAvailable: true,
          linkId: links.find((l) => l.productId === dbp.id)!.linkId,
          pros: bp.pros,
          cons: bp.cons,
          bestFor: bp.bestFor,
        });
      }
      // Seed prices for kitchen: 15,000 / 31,900 / 48,800 / 68,700 / 85,600 KRW.
      expect(post.products.map((p) => p.price)).toEqual([15000, 31900, 48800, 68700, 85600]);
      expect(post.products[0]!.name).toBe("에어프라이어 5L");

      expect(post.comparison.columns).toEqual(body.comparison.columns);
      expect(post.comparison.rows).toEqual(
        body.comparison.rows.map((r) => ({
          productId: r.productId,
          name: dbProducts.find((x) => x.id === r.productId)!.name,
          cells: r.cells,
        })),
      );
    });

    it("follows body order, not post_products rank", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const body = row.bodyJson as GuideDraft;
      const reordered: GuideDraft = { ...body, products: [...body.products].reverse() };
      await db.update(schema.posts).set({ bodyJson: reordered }).where(eq(schema.posts.id, row.id));
      const post = (await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" }))!;
      expect(post.products.map((p) => p.productId)).toEqual(reordered.products.map((p) => p.productId));
    });

    it("reads price, name, image and availability from the products table", async () => {
      const fryer = await productByName(db, "에어프라이어 5L");
      await db
        .update(schema.products)
        .set({ price: 12345, name: "에어프라이어 5L 신형", isAvailable: false, imageUrl: "https://image.coupangcdn.com/x.jpg" })
        .where(eq(schema.products.id, fryer.id));
      const post = (await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" }))!;
      const p = post.products.find((x) => x.productId === fryer.id)!;
      expect(p.price).toBe(12345);
      expect(p.name).toBe("에어프라이어 5L 신형");
      expect(p.isAvailable).toBe(false);
      expect(p.imageUrl).toBe("https://image.coupangcdn.com/x.jpg");
      expect(post.comparison.rows.find((r) => r.productId === fryer.id)!.name).toBe("에어프라이어 5L 신형");
    });

    it("returns a null linkId when the post_products row has no link", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const fryer = await productByName(db, "에어프라이어 5L");
      await db.update(schema.postProducts).set({ linkId: null }).where(eq(schema.postProducts.productId, fryer.id));
      const post = (await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" }))!;
      expect(post.id).toBe(row.id);
      expect(post.products.find((x) => x.productId === fryer.id)!.linkId).toBeNull();
    });

    it("returns null for an unknown slug", async () => {
      expect(await getPublishedPost(db, { slug: "no-such-guide", type: "guide" })).toBeNull();
    });

    it("returns null for the wrong type", async () => {
      expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "review" })).toBeNull();
    });

    it("returns a review-type post only for type review", async () => {
      await db.update(schema.posts).set({ type: "review" }).where(eq(schema.posts.slug, PUBLISHED_SLUG));
      expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" })).toBeNull();
      const post = await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "review" });
      expect(post?.type).toBe("review");
    });

    it("returns null for the seed in_review and draft posts", async () => {
      expect(await getPublishedPost(db, { slug: IN_REVIEW_SLUG, type: "guide" })).toBeNull();
      expect(await getPublishedPost(db, { slug: DRAFT_SLUG, type: "guide" })).toBeNull();
    });

    it.each<PostStatus>(["topic_candidate", "products_collected", "draft", "in_review", "scheduled", "needs_update", "unpublished"])(
      "returns null when the post status is %s",
      async (status) => {
        await setStatus(db, PUBLISHED_SLUG, status);
        expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" })).toBeNull();
      },
    );

    it("returns null when the post has no price basis date (prices are never shown without one)", async () => {
      await db.update(schema.posts).set({ priceBasisDate: null }).where(eq(schema.posts.slug, PUBLISHED_SLUG));
      expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" })).toBeNull();
    });

    it("returns null when body_json fails draft validation", async () => {
      await db.update(schema.posts).set({ bodyJson: {} }).where(eq(schema.posts.slug, PUBLISHED_SLUG));
      expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" })).toBeNull();
    });

    it("returns null when body_json smuggles in a price field", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const body = row.bodyJson as GuideDraft;
      const bad = { ...body, products: body.products.map((p, i) => (i === 0 ? { ...p, price: 9900 } : p)) };
      await db.update(schema.posts).set({ bodyJson: bad }).where(eq(schema.posts.id, row.id));
      expect(await getPublishedPost(db, { slug: PUBLISHED_SLUG, type: "guide" })).toBeNull();
    });
  });

  describe("listPublishedPosts", () => {
    it("returns only the published seed post", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const list = await listPublishedPosts(db);
      expect(list).toEqual([
        {
          id: row.id,
          slug: PUBLISHED_SLUG,
          type: "guide",
          title: row.title,
          summary: (row.bodyJson as GuideDraft).summary,
          publishedAt: new Date("2026-11-25T01:00:00Z"),
          categorySlug: "kitchen",
          categoryName: "주방",
        },
      ]);
    });

    it("orders newest publishedAt first and filters by type, category and limit", async () => {
      await setStatus(db, DRAFT_SLUG, "published", new Date("2026-11-26T01:00:00Z"));
      expect((await listPublishedPosts(db)).map((p) => p.slug)).toEqual([DRAFT_SLUG, PUBLISHED_SLUG]);
      expect((await listPublishedPosts(db, { limit: 1 })).map((p) => p.slug)).toEqual([DRAFT_SLUG]);
      expect((await listPublishedPosts(db, { categorySlug: "kitchen" })).map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
      expect((await listPublishedPosts(db, { categorySlug: "camping" })).map((p) => p.slug)).toEqual([]);
      expect((await listPublishedPosts(db, { type: "review" })).map((p) => p.slug)).toEqual([]);
      expect((await listPublishedPosts(db, { type: "guide" })).map((p) => p.slug)).toEqual([DRAFT_SLUG, PUBLISHED_SLUG]);
    });

    it("returns nothing when no post is published", async () => {
      await setStatus(db, PUBLISHED_SLUG, "unpublished");
      expect(await listPublishedPosts(db)).toEqual([]);
    });
  });

  describe("pageGuides (the /guide list: search, 20 a page, a chosen page size)", () => {
    beforeEach(async () => {
      await setStatus(db, DRAFT_SLUG, "published", new Date("2026-11-26T01:00:00Z"));
      await setStatus(db, IN_REVIEW_SLUG, "published", new Date("2026-11-27T01:00:00Z"));
    });

    it("pages published guides newest first, 20 a page by default", async () => {
      const r = await pageGuides(db, {});
      expect(r.perPage).toBe(20);
      expect(r).toMatchObject({ total: 3, page: 1, pageCount: 1 });
      expect(r.posts.map((p) => p.slug)).toEqual([IN_REVIEW_SLUG, DRAFT_SLUG, PUBLISHED_SLUG]);
    });

    it("honours an allowed page size and page, clamping a page past the end and an unknown size", async () => {
      expect(GUIDE_PAGE_SIZES).toEqual([10, 20, 50]);
      const r = await pageGuides(db, { perPage: 10, page: 1 });
      expect(r.perPage).toBe(10);
      expect((await pageGuides(db, { perPage: 7 })).perPage).toBe(20);
      const last = await pageGuides(db, { page: 99 });
      expect(last.page).toBe(1);
      expect(last.posts).toHaveLength(3);
    });

    it("searches the title and body (case-insensitive) and counts only the matches", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const word = row.title.slice(0, 4);
      const r = await pageGuides(db, { q: word });
      expect(r.posts.map((p) => p.slug)).toContain(PUBLISHED_SLUG);
      expect(r.total).toBe(r.posts.length);
      expect((await pageGuides(db, { q: "없는검색어zz" })).total).toBe(0);
      // LIKE wildcards are literal.
      expect((await pageGuides(db, { q: "%%" })).total).toBe(0);
    });

    it("never lists a post that is not published", async () => {
      await setStatus(db, DRAFT_SLUG, "unpublished");
      expect((await pageGuides(db, {})).posts.map((p) => p.slug)).not.toContain(DRAFT_SLUG);
    });
  });

  describe("listCategories", () => {
    it("returns only categories with at least one published post, by id (step 9-6)", async () => {
      expect(await listCategories(db)).toEqual([{ slug: "kitchen", name: "주방", postCount: 1 }]);
    });

    it("shows a category once a post in it is published", async () => {
      await setStatus(db, IN_REVIEW_SLUG, "published", new Date("2026-11-26T01:00:00Z"));
      expect((await listCategories(db)).map((c) => c.slug)).toEqual(["kitchen", "camping"]);
      const camping = (await listCategories(db)).find((c) => c.slug === "camping")!;
      expect(camping.postCount).toBe(1);
    });

    it("hides a category again when its only published post is unpublished", async () => {
      await setStatus(db, PUBLISHED_SLUG, "unpublished");
      expect(await listCategories(db)).toEqual([]);
    });

    it("does not count draft, in-review or scheduled posts", async () => {
      await setStatus(db, IN_REVIEW_SLUG, "scheduled");
      expect((await listCategories(db)).map((c) => c.slug)).toEqual(["kitchen"]);
    });
  });

  describe("getCategoryPage", () => {
    it("returns null for an unknown category", async () => {
      expect(await getCategoryPage(db, "no-such-category")).toBeNull();
    });

    it("marks a category with published posts as indexable", async () => {
      expect((await getCategoryPage(db, "kitchen"))!.indexable).toBe(true);
    });

    it("still returns a category without published posts, marked not indexable (noindex)", async () => {
      const page = (await getCategoryPage(db, "baby"))!;
      expect(page.category).toEqual({ slug: "baby", name: "육아" });
      expect(page.posts).toEqual([]);
      expect(page.indexable).toBe(false);
    });

    it("returns the kitchen category with its published posts and available products", async () => {
      const page = (await getCategoryPage(db, "kitchen"))!;
      expect(page.category).toEqual({ slug: "kitchen", name: "주방" });
      expect(page.posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
      expect(page.posts[0]).toMatchObject({ categorySlug: "kitchen", categoryName: "주방" });

      const kitchen = (await db.select().from(schema.products).where(eq(schema.products.categoryId, 1))).sort(
        (a, b) => a.id - b.id,
      );
      expect(page.products.map((p) => p.productId)).toEqual(kitchen.map((p) => p.id));
      const first = page.products[0]!;
      expect(first).toEqual({
        productId: kitchen[0]!.id,
        name: "에어프라이어 5L",
        price: 15000,
        isRocket: true,
        isAvailable: true,
        linkId: expect.any(Number),
        basisDate: "2026-11-25",
      });
    });

    it("lists no posts for a category whose only post is not published", async () => {
      const page = (await getCategoryPage(db, "camping"))!;
      expect(page.category).toEqual({ slug: "camping", name: "캠핑" });
      expect(page.posts).toEqual([]);
      expect(page.products.length).toBeGreaterThan(0);
    });

    it("excludes unavailable products", async () => {
      const fryer = await productByName(db, "에어프라이어 5L");
      await db.update(schema.products).set({ isAvailable: false }).where(eq(schema.products.id, fryer.id));
      const page = (await getCategoryPage(db, "kitchen"))!;
      expect(page.products.map((p) => p.productId)).not.toContain(fryer.id);
      expect(page.products.every((p) => p.isAvailable)).toBe(true);
    });

    it("uses the KST date of last_checked_at as basisDate and leaves out never-checked products (no price without a basis date)", async () => {
      const fryer = await productByName(db, "에어프라이어 5L");
      // 2026-11-26 23:30 KST = 2026-11-26T14:30Z; 2026-11-27 00:30 KST = 2026-11-26T15:30Z
      await db
        .update(schema.products)
        .set({ lastCheckedAt: new Date("2026-11-26T15:30:00Z") })
        .where(eq(schema.products.id, fryer.id));
      const kettle = await productByName(db, "전기포트 1.7L");
      await db.update(schema.products).set({ lastCheckedAt: null }).where(eq(schema.products.id, kettle.id));
      const page = (await getCategoryPage(db, "kitchen"))!;
      expect(page.products.find((p) => p.productId === fryer.id)!.basisDate).toBe("2026-11-27");
      expect(page.products.find((p) => p.productId === kettle.id)).toBeUndefined();
      expect(page.products.every((p) => typeof p.basisDate === "string")).toBe(true);
    });

    it("returns at most 12 products", async () => {
      await db.insert(schema.products).values(
        Array.from({ length: 10 }, (_, i) => ({
          coupangProductId: `mock-kitchen-extra-${i + 1}`,
          name: `주방 추가 상품 ${i + 1}`,
          price: 10000 + i * 100,
          categoryId: 1,
          lastCheckedAt: new Date("2026-11-25T00:00:00Z"),
        })),
      );
      const page = (await getCategoryPage(db, "kitchen"))!;
      expect(page.products).toHaveLength(12);
      const ids = page.products.map((p) => p.productId);
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
    });
  });

  describe("searchPublished", () => {
    it("leaves out products whose price was never checked (no price without a basis date)", async () => {
      const fryer = await productByName(db, "에어프라이어 5L");
      await db.update(schema.products).set({ lastCheckedAt: null }).where(eq(schema.products.id, fryer.id));
      const res = await searchPublished(db, "에어프라이어");
      expect(res.products.find((p) => p.productId === fryer.id)).toBeUndefined();
      expect(res.products.every((p) => typeof p.basisDate === "string")).toBe(true);
    });

    it("finds the published post by title and the matching product by name", async () => {
      const row = await postBySlug(db, PUBLISHED_SLUG);
      const res = await searchPublished(db, "에어프라이어");
      expect(res.posts.map((p) => p.id)).toEqual([row.id]);
      expect(res.posts[0]).toMatchObject({ slug: PUBLISHED_SLUG, categorySlug: "kitchen", categoryName: "주방" });
      const fryer = await productByName(db, "에어프라이어 5L");
      expect(res.products).toContainEqual({
        productId: fryer.id,
        name: "에어프라이어 5L",
        price: 15000,
        categoryName: "주방",
        linkId: expect.any(Number),
        basisDate: "2026-11-25",
      });
    });

    it("matches the summary and body text of a published post", async () => {
      expect((await searchPublished(db, "바스켓 크기")).posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
      // Only in a product's pros inside body_json.
      expect((await searchPublished(db, "감자튀김")).posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
      // Only in a FAQ answer.
      expect((await searchPublished(db, "종이 호일")).posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
    });

    it("is case-insensitive", async () => {
      const hub = await productByName(db, "USB-C 멀티허브");
      expect((await searchPublished(db, "usb-c")).products.map((p) => p.productId)).toContain(hub.id);
      await db.update(schema.posts).set({ title: "Air Fryer 고르는 법" }).where(eq(schema.posts.slug, PUBLISHED_SLUG));
      expect((await searchPublished(db, "AIR fryer")).posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
    });

    it("trims the query", async () => {
      expect((await searchPublished(db, "  에어프라이어  ")).posts.map((p) => p.slug)).toEqual([PUBLISHED_SLUG]);
    });

    it.each(["", " ", "에", "  에  ", "a"])("returns nothing for the short query %j", async (q) => {
      expect(await searchPublished(db, q)).toEqual({ posts: [], products: [] });
    });

    it("never returns in_review or draft posts", async () => {
      const camping = await searchPublished(db, "동계 캠핑");
      expect(camping.posts).toEqual([]);
      const earbuds = await searchPublished(db, "무선 이어폰");
      expect(earbuds.posts).toEqual([]);
      // Products are DB facts and can still match by name.
      expect(earbuds.products.map((p) => p.name)).toContain("무선 이어폰");
    });

    it("stops returning a post once it is unpublished", async () => {
      await setStatus(db, PUBLISHED_SLUG, "unpublished");
      expect((await searchPublished(db, "에어프라이어")).posts).toEqual([]);
    });

    it.each(["%%", "__", "%_", "a%", "_%_"])("treats LIKE wildcards in %j literally", async (q) => {
      expect(await searchPublished(db, q)).toEqual({ posts: [], products: [] });
    });

    it("honours limit", async () => {
      const res = await searchPublished(db, "캠핑", { limit: 1 });
      expect(res.products.length).toBeLessThanOrEqual(1);
      expect(res.posts.length).toBeLessThanOrEqual(1);
      const all = await searchPublished(db, "캠핑");
      expect(all.products.length).toBeGreaterThan(1); // 캠핑 의자, 캠핑 테이블
    });
  });

  describe("listForSitemap", () => {
    it("lists the published guide and its category only", async () => {
      const entries = await listForSitemap(db);
      expect(entries.map((e) => e.path).sort()).toEqual(["/c/kitchen", "/guide/air-fryer-guide"]);
      for (const e of entries) expect(e.lastModified).toBeInstanceOf(Date);
    });

    it("never lists non-published posts or their categories", async () => {
      const paths = (await listForSitemap(db)).map((e) => e.path);
      expect(paths).not.toContain(`/guide/${IN_REVIEW_SLUG}`);
      expect(paths).not.toContain(`/guide/${DRAFT_SLUG}`);
      expect(paths).not.toContain("/c/camping");
      expect(paths).not.toContain("/c/digital");
    });

    it("is empty when the only published post is unpublished", async () => {
      await setStatus(db, PUBLISHED_SLUG, "unpublished");
      expect(await listForSitemap(db)).toEqual([]);
    });

    it("uses /review/ for review posts", async () => {
      await db.update(schema.posts).set({ type: "review" }).where(eq(schema.posts.slug, PUBLISHED_SLUG));
      const paths = (await listForSitemap(db)).map((e) => e.path);
      expect(paths).toContain("/review/air-fryer-guide");
      expect(paths).not.toContain("/guide/air-fryer-guide");
    });
  });
});
