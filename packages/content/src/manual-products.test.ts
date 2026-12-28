import { PGlite } from "@electric-sql/pglite";
import { schema, type PostStatus } from "@repo/db";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ManualInputError,
  addManualProduct,
  createCategory,
  coupangPageUrl,
  createManualPost,
  isPartnersLink,
  listCategoryOptions,
  parseCoupangProductId,
  recheckManualPrice,
  setCategoryCoupangId,
} from "./manual-products";
import { isValidSlug } from "./slug";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

// 2026-11-27T00:00Z = 2026-11-27 09:00 KST
const NOW = new Date("2026-11-27T00:00:00Z");
// 2026-11-27T16:00Z = 2026-11-28 01:00 KST (UTC date differs from KST date)
const NOW_KST_NEXT_DAY = new Date("2026-11-27T16:00:00Z");
const EARLIER = new Date("2026-11-20T03:00:00Z"); // 2026-11-20 KST

const PRODUCT_URL = "https://www.coupang.com/vp/products/1234567?itemId=1&vendorItemId=2";
const PARTNERS_URL = "https://link.coupang.com/a/abc123";

/** Asserts the promise rejects with a ManualInputError on the given field. */
async function expectFieldError(promise: Promise<unknown>, field: string) {
  let caught: unknown;
  try {
    await promise;
  } catch (e) {
    caught = e;
  }
  expect(caught, `expected ManualInputError on "${field}"`).toBeInstanceOf(ManualInputError);
  const err = caught as ManualInputError;
  expect(err.field).toBe(field);
  expect(typeof err.message).toBe("string");
  expect(err.message).toMatch(/[가-힣]/); // Korean message for the admin UI
}

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE post_products, posts, links, product_prices, products, topics, categories RESTART IDENTITY CASCADE`,
  );
});

async function makeCategory(name = "주방가전", slug = "kitchen") {
  const [row] = await db.insert(schema.categories).values({ name, slug }).returning();
  return row!;
}

let urlSeq = 1000;
function nextProductUrl() {
  urlSeq += 1;
  return `https://www.coupang.com/vp/products/${urlSeq}`;
}

async function makeManualProduct(
  categoryId: number,
  overrides: Partial<Parameters<typeof addManualProduct>[1]> = {},
) {
  return addManualProduct(db, {
    categoryId,
    productUrl: nextProductUrl(),
    partnersUrl: PARTNERS_URL,
    name: "에어프라이어 5L",
    price: 40000,
    isRocket: true,
    now: NOW,
    ...overrides,
  });
}

async function productRow(id: number) {
  const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id));
  return row!;
}

async function pricesOf(productId: number) {
  return db
    .select()
    .from(schema.productPrices)
    .where(eq(schema.productPrices.productId, productId))
    .orderBy(asc(schema.productPrices.id));
}

async function linksOf(productId: number) {
  return db
    .select()
    .from(schema.links)
    .where(eq(schema.links.productId, productId))
    .orderBy(asc(schema.links.id));
}

async function postRow(id: number) {
  const [row] = await db.select().from(schema.posts).where(eq(schema.posts.id, id));
  return row!;
}

let postSeq = 0;
/** Inserts a post with the given status containing the given products. */
async function insertPostWith(
  productIds: number[],
  status: PostStatus,
  extra: { scheduledAt?: Date | null; priceBasisDate?: string | null } = {},
) {
  postSeq += 1;
  const [post] = await db
    .insert(schema.posts)
    .values({
      type: "guide",
      slug: `existing-post-${postSeq}`,
      title: `기존 글 ${postSeq}`,
      bodyJson: {},
      status,
      scheduledAt: extra.scheduledAt ?? null,
      priceBasisDate: extra.priceBasisDate ?? "2026-11-01",
    })
    .returning();
  await db
    .insert(schema.postProducts)
    .values(productIds.map((productId, i) => ({ postId: post!.id, productId, rank: i + 1 })));
  return post!;
}

// ---------------------------------------------------------------------------

describe("parseCoupangProductId", () => {
  it.each([
    ["https://www.coupang.com/vp/products/1234567", "1234567"],
    ["https://coupang.com/vp/products/42", "42"],
    ["https://m.coupang.com/vp/products/987", "987"],
    ["https://www.coupang.com/vp/products/1234567?itemId=1&vendorItemId=2", "1234567"],
  ])("accepts %s", (url, id) => {
    expect(parseCoupangProductId(url)).toBe(id);
  });

  it.each([
    ["http (not https)", "http://www.coupang.com/vp/products/123"],
    ["lookalike suffix host", "https://coupang.com.evil.kr/vp/products/123"],
    ["lookalike prefix host", "https://evilcoupang.com/vp/products/123"],
    ["partners short link", "https://link.coupang.com/a/abc"],
    ["missing id", "https://www.coupang.com/vp/products/"],
    ["non-digit id", "https://www.coupang.com/vp/products/abc"],
    ["mixed id", "https://www.coupang.com/vp/products/12ab"],
    ["other path", "https://www.coupang.com/np/search?q=123"],
    ["garbage", "not a url"],
    ["empty", ""],
    ["username in url", "https://user@www.coupang.com/vp/products/123"],
    ["username and password in url", "https://user:pass@www.coupang.com/vp/products/123"],
  ])("rejects %s", (_label, url) => {
    expect(parseCoupangProductId(url)).toBeNull();
  });
});

describe("isPartnersLink", () => {
  it.each([
    "https://link.coupang.com/a/abc123",
    "https://link.coupang.com/re/AFFSDP?lptag=AF123",
    "https://coupa.ng/bXyZ12",
  ])("accepts %s", (url) => {
    expect(isPartnersLink(url)).toBe(true);
  });

  it.each([
    ["plain product page (no commission)", "https://www.coupang.com/vp/products/1"],
    ["http", "http://link.coupang.com/a/abc123"],
    ["http short", "http://coupa.ng/bXyZ12"],
    ["link.coupang.com other path", "https://link.coupang.com/b/abc"],
    ["link.coupang.com root", "https://link.coupang.com/"],
    ["coupa.ng empty path", "https://coupa.ng/"],
    ["lookalike suffix host", "https://link.coupang.com.evil.kr/a/abc"],
    ["lookalike prefix host", "https://xcoupa.ng/abc"],
    ["credentials", "https://user:pass@link.coupang.com/a/abc"],
    ["username only", "https://user@coupa.ng/abc"],
    ["garbage", "coupang link"],
    ["empty", ""],
  ])("rejects %s", (_label, url) => {
    expect(isPartnersLink(url)).toBe(false);
  });
});

describe("createCategory", () => {
  it("creates a category with a trimmed name", async () => {
    const { id } = await createCategory(db, { name: "  생활용품  ", slug: "living" });
    const [row] = await db.select().from(schema.categories).where(eq(schema.categories.id, id));
    expect(row).toMatchObject({ name: "생활용품", slug: "living" });
  });

  it("accepts a 1-char and a 30-char name", async () => {
    await expect(createCategory(db, { name: "책", slug: "books" })).resolves.toHaveProperty("id");
    await expect(createCategory(db, { name: "가".repeat(30), slug: "long-name" })).resolves.toHaveProperty("id");
  });

  it("rejects an empty or whitespace-only name", async () => {
    await expectFieldError(createCategory(db, { name: "   ", slug: "blank" }), "name");
  });

  it("rejects a name longer than 30 chars", async () => {
    await expectFieldError(createCategory(db, { name: "가".repeat(31), slug: "too-long" }), "name");
  });

  it.each(["Kitchen", "주방", "ab", "kitchen_goods", "-kitchen", "kitchen--goods"])(
    "rejects invalid slug %s",
    async (slug) => {
      await expectFieldError(createCategory(db, { name: "주방", slug }), "slug");
    },
  );

  it("rejects a duplicate slug", async () => {
    await createCategory(db, { name: "주방", slug: "kitchen" });
    await expectFieldError(createCategory(db, { name: "주방 2", slug: "kitchen" }), "slug");
  });

  // Step 9-4: optional Coupang best-category id.
  async function coupangIdOf(id: number) {
    const [row] = await db.select().from(schema.categories).where(eq(schema.categories.id, id));
    return row!.coupangCategoryId;
  }

  it("stores no Coupang category id when it is omitted", async () => {
    const { id } = await createCategory(db, { name: "주방", slug: "kitchen" });
    expect(await coupangIdOf(id)).toBeNull();
  });

  it("stores no Coupang category id when it is null", async () => {
    const { id } = await createCategory(db, { name: "주방", slug: "kitchen", coupangCategoryId: null });
    expect(await coupangIdOf(id)).toBeNull();
  });

  it("stores a Coupang best-category id as text", async () => {
    const { id } = await createCategory(db, { name: "주방", slug: "kitchen", coupangCategoryId: 1013 });
    expect(await coupangIdOf(id)).toBe("1013");
  });

  it.each([1003, 0, -1, 1013.5, 9999, Number.NaN])("rejects Coupang category id %s outside the best-category table", async (cid) => {
    await expectFieldError(createCategory(db, { name: "주방", slug: "kitchen", coupangCategoryId: cid }), "coupangCategoryId");
    expect(await db.select().from(schema.categories)).toEqual([]);
  });

  it("rejects a Coupang category id another category already uses", async () => {
    await createCategory(db, { name: "주방", slug: "kitchen", coupangCategoryId: 1013 });
    await expectFieldError(
      createCategory(db, { name: "주방 2", slug: "kitchen-two", coupangCategoryId: 1013 }),
      "coupangCategoryId",
    );
    expect(await db.select().from(schema.categories)).toHaveLength(1);
  });

  it("lets several categories have no Coupang category id", async () => {
    await createCategory(db, { name: "주방", slug: "kitchen" });
    await createCategory(db, { name: "생활", slug: "living", coupangCategoryId: null });
    expect(await db.select().from(schema.categories)).toHaveLength(2);
  });
});

describe("setCategoryCoupangId", () => {
  async function coupangIdOf(id: number) {
    const [row] = await db.select().from(schema.categories).where(eq(schema.categories.id, id));
    return row!.coupangCategoryId;
  }

  it("links a category to a Coupang best-category id (stored as text)", async () => {
    const cat = await makeCategory();
    await setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1013 });
    expect(await coupangIdOf(cat.id)).toBe("1013");
  });

  it("changes an existing link to another id", async () => {
    const cat = await makeCategory();
    await setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1013 });
    await setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1014 });
    expect(await coupangIdOf(cat.id)).toBe("1014");
  });

  it("rejects a missing category", async () => {
    await expectFieldError(setCategoryCoupangId(db, { categoryId: 9999, coupangCategoryId: 1013 }), "categoryId");
  });

  it("rejects a non-integer category id", async () => {
    await expectFieldError(setCategoryCoupangId(db, { categoryId: 1.5, coupangCategoryId: 1013 }), "categoryId");
  });

  it.each([1003, 0, -1, 1013.5, 9999, Number.NaN])("rejects Coupang category id %s outside the best-category table", async (cid) => {
    const cat = await makeCategory();
    await expectFieldError(setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: cid }), "coupangCategoryId");
    expect(await coupangIdOf(cat.id)).toBeNull();
  });

  it("rejects an id already used by another category and leaves both unchanged", async () => {
    const kitchen = await makeCategory("주방", "kitchen");
    const living = await makeCategory("생활", "living");
    await setCategoryCoupangId(db, { categoryId: kitchen.id, coupangCategoryId: 1013 });
    await setCategoryCoupangId(db, { categoryId: living.id, coupangCategoryId: 1014 });
    await expectFieldError(setCategoryCoupangId(db, { categoryId: living.id, coupangCategoryId: 1013 }), "coupangCategoryId");
    expect(await coupangIdOf(kitchen.id)).toBe("1013");
    expect(await coupangIdOf(living.id)).toBe("1014");
  });

  it("accepts setting the same id on the same category again", async () => {
    const cat = await makeCategory();
    await setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1013 });
    await expect(setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1013 })).resolves.toBeUndefined();
    expect(await coupangIdOf(cat.id)).toBe("1013");
  });

  it("clears the link with null, after which another category may take the id", async () => {
    const kitchen = await makeCategory("주방", "kitchen");
    const other = await makeCategory("주방 2", "kitchen-two");
    await setCategoryCoupangId(db, { categoryId: kitchen.id, coupangCategoryId: 1013 });
    await setCategoryCoupangId(db, { categoryId: kitchen.id, coupangCategoryId: null });
    expect(await coupangIdOf(kitchen.id)).toBeNull();
    await setCategoryCoupangId(db, { categoryId: other.id, coupangCategoryId: 1013 });
    expect(await coupangIdOf(other.id)).toBe("1013");
  });

  it("clearing a category that has no link is fine", async () => {
    const cat = await makeCategory();
    await expect(setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: null })).resolves.toBeUndefined();
    expect(await coupangIdOf(cat.id)).toBeNull();
  });

  it("does not touch other columns of the category", async () => {
    const cat = await makeCategory("주방가전", "kitchen");
    await setCategoryCoupangId(db, { categoryId: cat.id, coupangCategoryId: 1013 });
    const [row] = await db.select().from(schema.categories).where(eq(schema.categories.id, cat.id));
    expect(row).toMatchObject({ name: "주방가전", slug: "kitchen" });
  });
});

describe("addManualProduct", () => {
  it("refuses to overwrite a product that came from the Coupang API", async () => {
    const cat = await makeCategory();
    const productId = parseCoupangProductId(PRODUCT_URL)!;
    const [api] = await db
      .insert(schema.products)
      .values({ coupangProductId: productId, name: "API 상품", price: 50000, categoryId: cat.id, lastCheckedAt: EARLIER })
      .returning();
    await expectFieldError(
      addManualProduct(db, { categoryId: cat.id, productUrl: PRODUCT_URL, partnersUrl: PARTNERS_URL, name: "덮어쓰기", price: 1000, isRocket: false, now: NOW }),
      "productUrl",
    );
    const row = await productRow(api!.id);
    expect(row).toMatchObject({ name: "API 상품", price: 50000, source: "api" });
    expect(await linksOf(api!.id)).toHaveLength(0);
  });

  it("creates a manual product with price history and a partners link", async () => {
    const cat = await makeCategory();
    const result = await addManualProduct(db, {
      categoryId: cat.id,
      productUrl: PRODUCT_URL,
      partnersUrl: PARTNERS_URL,
      name: "  에어프라이어 5L  ",
      price: 39900,
      isRocket: true,
      now: NOW,
    });
    expect(result.created).toBe(true);

    const product = await productRow(result.productId);
    expect(product).toMatchObject({
      coupangProductId: "1234567",
      name: "에어프라이어 5L",
      price: 39900,
      isRocket: true,
      categoryId: cat.id,
      source: "manual",
      imageUrl: null,
      isAvailable: true,
    });
    expect(product.lastCheckedAt?.toISOString()).toBe(NOW.toISOString());

    const prices = await pricesOf(result.productId);
    expect(prices).toHaveLength(1);
    expect(prices[0]!.price).toBe(39900);
    expect(prices[0]!.checkedAt.toISOString()).toBe(NOW.toISOString());

    const links = await linksOf(result.productId);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ id: result.linkId, deeplinkUrl: PARTNERS_URL, subId: "manual" });
  });

  it("uses the given subId for the link", async () => {
    const cat = await makeCategory();
    const result = await makeManualProduct(cat.id, { subId: "blog01" });
    const links = await linksOf(result.productId);
    expect(links[0]!.subId).toBe("blog01");
  });

  it("rejects a missing category", async () => {
    await expectFieldError(
      addManualProduct(db, {
        categoryId: 9999,
        productUrl: PRODUCT_URL,
        partnersUrl: PARTNERS_URL,
        name: "에어프라이어",
        price: 10000,
        isRocket: false,
        now: NOW,
      }),
      "categoryId",
    );
  });

  it.each(["https://coupang.com.evil.kr/vp/products/1", "http://www.coupang.com/vp/products/1", "garbage"])(
    "rejects product URL %s",
    async (productUrl) => {
      const cat = await makeCategory();
      await expectFieldError(makeManualProduct(cat.id, { productUrl }), "productUrl");
    },
  );

  it.each(["https://www.coupang.com/vp/products/1", "https://link.coupang.com.evil.kr/a/x", "http://coupa.ng/x"])(
    "rejects partners URL %s",
    async (partnersUrl) => {
      const cat = await makeCategory();
      await expectFieldError(makeManualProduct(cat.id, { partnersUrl }), "partnersUrl");
    },
  );

  it.each([" a ", "", "가".repeat(201)])("rejects name %j", async (name) => {
    const cat = await makeCategory();
    await expectFieldError(makeManualProduct(cat.id, { name }), "name");
  });

  it("accepts a 2-char and a 200-char name", async () => {
    const cat = await makeCategory();
    await expect(makeManualProduct(cat.id, { name: "컵" + "1" })).resolves.toHaveProperty("created", true);
    await expect(makeManualProduct(cat.id, { name: "가".repeat(200) })).resolves.toHaveProperty("created", true);
  });

  it.each([0, -100, 1.5, Number.NaN, 100_000_001, Number.POSITIVE_INFINITY])("rejects price %s", async (price) => {
    const cat = await makeCategory();
    await expectFieldError(makeManualProduct(cat.id, { price }), "price");
  });

  it("accepts boundary prices 1 and 100,000,000", async () => {
    const cat = await makeCategory();
    await expect(makeManualProduct(cat.id, { price: 1 })).resolves.toHaveProperty("created", true);
    await expect(makeManualProduct(cat.id, { price: 100_000_000 })).resolves.toHaveProperty("created", true);
  });

  it("writes nothing when validation fails", async () => {
    const cat = await makeCategory();
    await expect(makeManualProduct(cat.id, { price: 0 })).rejects.toBeInstanceOf(ManualInputError);
    expect(await db.select().from(schema.products)).toHaveLength(0);
    expect(await db.select().from(schema.links)).toHaveLength(0);
    expect(await db.select().from(schema.productPrices)).toHaveLength(0);
  });

  it("updates the same product on a second call and reuses an identical link", async () => {
    const cat = await makeCategory();
    const first = await addManualProduct(db, {
      categoryId: cat.id,
      productUrl: PRODUCT_URL,
      partnersUrl: PARTNERS_URL,
      name: "에어프라이어 5L",
      price: 39900,
      isRocket: true,
      now: EARLIER,
    });
    const second = await addManualProduct(db, {
      categoryId: cat.id,
      // same product id, different host/query
      productUrl: "https://m.coupang.com/vp/products/1234567",
      partnersUrl: PARTNERS_URL,
      name: "에어프라이어 5L 신형",
      price: 35900,
      isRocket: false,
      now: NOW,
    });

    expect(second.created).toBe(false);
    expect(second.productId).toBe(first.productId);
    expect(second.linkId).toBe(first.linkId);
    expect(await db.select().from(schema.products)).toHaveLength(1);

    const product = await productRow(first.productId);
    expect(product).toMatchObject({ name: "에어프라이어 5L 신형", price: 35900, isRocket: false, source: "manual" });
    expect(product.lastCheckedAt?.toISOString()).toBe(NOW.toISOString());

    const prices = await pricesOf(first.productId);
    expect(prices.map((p) => p.price)).toEqual([39900, 35900]);
    expect(await linksOf(first.productId)).toHaveLength(1);
  });

  it("adds a new link row when the partners URL differs", async () => {
    const cat = await makeCategory();
    const first = await makeManualProduct(cat.id, { productUrl: PRODUCT_URL, now: EARLIER });
    const second = await makeManualProduct(cat.id, {
      productUrl: PRODUCT_URL,
      partnersUrl: "https://coupa.ng/newLink1",
      now: NOW,
    });
    expect(second.created).toBe(false);
    expect(second.linkId).not.toBe(first.linkId);
    const links = await linksOf(first.productId);
    expect(links.map((l) => l.deeplinkUrl)).toEqual([PARTNERS_URL, "https://coupa.ng/newLink1"]);
  });
});

describe("coupangPageUrl", () => {
  it("opens the exact option of an API link, without affiliate parameters", () => {
    const link = "https://link.coupang.com/re/AFFSDP?lptag=AF1&subid=x&pageKey=123&itemId=45&vendorItemId=67&token=t";
    expect(coupangPageUrl("123", link)).toBe("https://www.coupang.com/vp/products/123?itemId=45&vendorItemId=67");
  });

  it("falls back to the product page, and to null for a non-numeric id", () => {
    expect(coupangPageUrl("123", PARTNERS_URL)).toBe("https://www.coupang.com/vp/products/123");
    expect(coupangPageUrl("123", "https://link.coupang.com/re/AFFSDP?pageKey=999&itemId=45")).toBe("https://www.coupang.com/vp/products/123");
    expect(coupangPageUrl("123", null)).toBe("https://www.coupang.com/vp/products/123");
    expect(coupangPageUrl("mock-1", null)).toBeNull();
  });
});

describe("recheckManualPrice", () => {
  it("updates price, lastCheckedAt and availability and appends history", async () => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const result = await recheckManualPrice(db, { productId, price: 39000, now: NOW });
    expect(result.flaggedPosts).toBe(0);

    const product = await productRow(productId);
    expect(product.price).toBe(39000);
    expect(product.isAvailable).toBe(true);
    expect(product.lastCheckedAt?.toISOString()).toBe(NOW.toISOString());
    const prices = await pricesOf(productId);
    expect(prices.map((p) => p.price)).toEqual([40000, 39000]);
    expect(prices[1]!.checkedAt.toISOString()).toBe(NOW.toISOString());
  });

  // 2026-12-28: products the search never finds kept their posts locked on an old basis date.
  it("also confirms an api product, which unlocks the basis date of its in-review post", async () => {
    const cat = await makeCategory();
    const [api] = await db
      .insert(schema.products)
      .values({ coupangProductId: "555", name: "API 상품", price: 10000, categoryId: cat.id, lastCheckedAt: EARLIER })
      .returning();
    const post = await insertPostWith([api!.id], "in_review", { priceBasisDate: "2026-11-01" });
    await recheckManualPrice(db, { productId: api!.id, price: 9900, now: NOW });
    expect(await productRow(api!.id)).toMatchObject({ price: 9900, source: "api", lastCheckedAt: NOW });
    expect(await postRow(post.id)).toMatchObject({ status: "in_review", priceBasisDate: "2026-11-27" });
  });

  it("rejects a missing product", async () => {
    await expectFieldError(recheckManualPrice(db, { productId: 9999, price: 9000, now: NOW }), "productId");
  });

  it.each([0, -1, 1.5, Number.NaN, 100_000_001])("rejects price %s", async (price) => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { now: EARLIER });
    await expectFieldError(recheckManualPrice(db, { productId, price, now: NOW }), "price");
  });

  it("flags published and scheduled posts when the price moves 10% or more", async () => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const published = await insertPostWith([productId], "published");
    const scheduled = await insertPostWith([productId], "scheduled", { scheduledAt: new Date("2026-11-28T01:00:00Z") });
    const draft = await insertPostWith([productId], "draft");
    const inReview = await insertPostWith([productId], "in_review");

    const result = await recheckManualPrice(db, { productId, price: 44000, now: NOW }); // exactly +10%
    expect(result.flaggedPosts).toBe(2);

    expect(await postRow(published.id)).toMatchObject({ status: "needs_update", scheduledAt: null });
    expect(await postRow(scheduled.id)).toMatchObject({ status: "needs_update", scheduledAt: null });
    expect((await postRow(draft.id)).status).toBe("draft");
    expect((await postRow(inReview.id)).status).toBe("in_review");
  });

  it("flags on a price drop of 10% or more", async () => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const published = await insertPostWith([productId], "published");
    const result = await recheckManualPrice(db, { productId, price: 36000, now: NOW }); // exactly -10%
    expect(result.flaggedPosts).toBe(1);
    expect((await postRow(published.id)).status).toBe("needs_update");
  });

  it("does not flag posts for a change below 10%", async () => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const scheduledAt = new Date("2026-11-28T01:00:00Z");
    const published = await insertPostWith([productId], "published");
    const scheduled = await insertPostWith([productId], "scheduled", { scheduledAt });

    const result = await recheckManualPrice(db, { productId, price: 43999, now: NOW });
    expect(result.flaggedPosts).toBe(0);
    expect((await postRow(published.id)).status).toBe("published");
    const s = await postRow(scheduled.id);
    expect(s.status).toBe("scheduled");
    expect(s.scheduledAt?.toISOString()).toBe(scheduledAt.toISOString());
  });

  it("flags posts when the product is unavailable even if the price is unchanged", async () => {
    const cat = await makeCategory();
    const { productId } = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const published = await insertPostWith([productId], "published");
    const result = await recheckManualPrice(db, { productId, price: 40000, isAvailable: false, now: NOW });
    expect(result.flaggedPosts).toBe(1);
    expect((await postRow(published.id)).status).toBe("needs_update");
    expect((await productRow(productId)).isAvailable).toBe(false);
  });

  it("does not touch posts that do not contain the product", async () => {
    const cat = await makeCategory();
    const a = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const b = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const other = await insertPostWith([b.productId], "published", { priceBasisDate: "2026-11-01" });
    const result = await recheckManualPrice(db, { productId: a.productId, price: 80000, now: NOW });
    expect(result.flaggedPosts).toBe(0);
    expect(await postRow(other.id)).toMatchObject({ status: "published", priceBasisDate: "2026-11-01" });
  });

  it("refreshes price_basis_date to the KST date of the oldest last_checked_at among the post's products", async () => {
    const cat = await makeCategory();
    const a = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const b = await makeManualProduct(cat.id, { price: 30000, now: new Date("2026-11-25T03:00:00Z") });
    const onlyA = await insertPostWith([a.productId], "products_collected");
    const both = await insertPostWith([a.productId, b.productId], "in_review");
    const draft = await insertPostWith([a.productId], "draft");
    const published = await insertPostWith([a.productId], "published");
    const unpublished = await insertPostWith([a.productId], "unpublished", { priceBasisDate: "2026-11-01" });

    // KST is already 2026-11-28 at this instant.
    await recheckManualPrice(db, { productId: a.productId, price: 40500, now: NOW_KST_NEXT_DAY });

    expect((await postRow(onlyA.id)).priceBasisDate).toBe("2026-11-28");
    // b was last checked 2026-11-25 KST, which is now the oldest.
    expect((await postRow(both.id)).priceBasisDate).toBe("2026-11-25");
    expect((await postRow(draft.id)).priceBasisDate).toBe("2026-11-28");
    expect((await postRow(published.id)).priceBasisDate).toBe("2026-11-28");
    expect((await postRow(unpublished.id)).priceBasisDate).toBe("2026-11-01");
  });

  // 2026-12-11: a post sent to needs_update must be re-datable, or its review stays locked.
  it("also refreshes the basis date of a needs_update post", async () => {
    const cat = await makeCategory();
    const a = await makeManualProduct(cat.id, { price: 40000, now: EARLIER });
    const flagged = await insertPostWith([a.productId], "needs_update", { priceBasisDate: "2026-11-01" });
    await recheckManualPrice(db, { productId: a.productId, price: 40000, now: NOW_KST_NEXT_DAY });
    expect(await postRow(flagged.id)).toMatchObject({ status: "needs_update", priceBasisDate: "2026-11-28" });
  });
});

describe("createManualPost", () => {
  async function threeProducts(categoryId: number) {
    const a = await makeManualProduct(categoryId, { name: "상품 A", now: new Date("2026-11-26T03:00:00Z") });
    const b = await makeManualProduct(categoryId, { name: "상품 B", now: EARLIER });
    const c = await makeManualProduct(categoryId, { name: "상품 C", now: NOW });
    return [a, b, c];
  }

  it("creates a products_collected guide post with ranked products", async () => {
    const cat = await makeCategory();
    const [a, b, c] = await threeProducts(cat.id);
    const { postId } = await createManualPost(db, {
      title: "  주방 소형가전 고르는 법  ",
      categoryId: cat.id,
      productIds: [c!.productId, a!.productId, b!.productId],
      now: NOW,
    });

    const post = await postRow(postId);
    expect(post).toMatchObject({
      type: "guide",
      status: "products_collected",
      title: "주방 소형가전 고르는 법",
      categoryId: cat.id,
      topicId: null,
      bodyJson: {},
      priceBasisDate: "2026-11-20", // oldest lastCheckedAt (EARLIER) in KST
    });
    expect(post.slug.startsWith("draft-")).toBe(true);
    expect(isValidSlug(post.slug)).toBe(true);

    const rows = await db
      .select()
      .from(schema.postProducts)
      .where(eq(schema.postProducts.postId, postId))
      .orderBy(asc(schema.postProducts.rank));
    expect(rows.map((r) => [r.productId, r.rank])).toEqual([
      [c!.productId, 1],
      [a!.productId, 2],
      [b!.productId, 3],
    ]);
    expect(rows.map((r) => r.linkId)).toEqual([c!.linkId, a!.linkId, b!.linkId]);
    for (const r of rows) {
      expect(r.pros).toEqual([]);
      expect(r.cons).toEqual([]);
    }
  });

  it("uses the KST date for price_basis_date", async () => {
    const cat = await makeCategory();
    const a = await makeManualProduct(cat.id, { now: NOW_KST_NEXT_DAY });
    const b = await makeManualProduct(cat.id, { now: NOW_KST_NEXT_DAY });
    const { postId } = await createManualPost(db, {
      title: "KST 기준일 확인 글",
      categoryId: cat.id,
      productIds: [a.productId, b.productId],
      now: NOW_KST_NEXT_DAY,
    });
    expect((await postRow(postId)).priceBasisDate).toBe("2026-11-28");
  });

  it("links each product to its newest link", async () => {
    const cat = await makeCategory();
    const url = nextProductUrl();
    const a1 = await makeManualProduct(cat.id, { productUrl: url, now: EARLIER });
    const a2 = await makeManualProduct(cat.id, { productUrl: url, partnersUrl: "https://coupa.ng/newer", now: NOW });
    expect(a2.linkId).not.toBe(a1.linkId);
    const b = await makeManualProduct(cat.id, { now: NOW });
    const { postId } = await createManualPost(db, {
      title: "최신 링크 확인 글",
      categoryId: cat.id,
      productIds: [a1.productId, b.productId],
      now: NOW,
    });
    const [row] = await db
      .select()
      .from(schema.postProducts)
      .where(eq(schema.postProducts.productId, a1.productId));
    expect(row!.postId).toBe(postId);
    expect(row!.linkId).toBe(a2.linkId);
  });

  it("does not collide on slug when called twice at the same now", async () => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    const ids = [a!.productId, b!.productId];
    const p1 = await createManualPost(db, { title: "첫 번째 수동 글", categoryId: cat.id, productIds: ids, now: NOW });
    const p2 = await createManualPost(db, { title: "두 번째 수동 글", categoryId: cat.id, productIds: ids, now: NOW });
    const s1 = (await postRow(p1.postId)).slug;
    const s2 = (await postRow(p2.postId)).slug;
    expect(s1).not.toBe(s2);
    expect(isValidSlug(s2)).toBe(true);
    expect(s2.startsWith("draft-")).toBe(true);
  });

  it("attaches a topic when given", async () => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    const [topic] = await db
      .insert(schema.topics)
      .values({ title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryId: cat.id, source: "manual" })
      .returning();
    const { postId } = await createManualPost(db, {
      title: "에어프라이어 고르는 법",
      categoryId: cat.id,
      productIds: [a!.productId, b!.productId],
      topicId: topic!.id,
      now: NOW,
    });
    expect((await postRow(postId)).topicId).toBe(topic!.id);
  });

  it("rejects a missing topic and a topic already used by a post", async () => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    const ids = [a!.productId, b!.productId];
    await expectFieldError(
      createManualPost(db, { title: "없는 주제 글입니다", categoryId: cat.id, productIds: ids, topicId: 9999, now: NOW }),
      "topicId",
    );
    const [topic] = await db
      .insert(schema.topics)
      .values({ title: "주제", keyword: "주제", categoryId: cat.id, source: "manual" })
      .returning();
    await createManualPost(db, { title: "주제를 쓴 첫 글", categoryId: cat.id, productIds: ids, topicId: topic!.id, now: NOW });
    await expectFieldError(
      createManualPost(db, { title: "주제를 쓴 둘째 글", categoryId: cat.id, productIds: ids, topicId: topic!.id, now: NOW }),
      "topicId",
    );
  });

  it.each(["", "     ", "네글자다", "  네글자다  ", "가".repeat(101)])("rejects title %j", async (title) => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    await expectFieldError(
      createManualPost(db, { title, categoryId: cat.id, productIds: [a!.productId, b!.productId], now: NOW }),
      "title",
    );
  });

  it("accepts 5-char and 100-char titles", async () => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    const ids = [a!.productId, b!.productId];
    await expect(createManualPost(db, { title: "다섯글자다", categoryId: cat.id, productIds: ids, now: NOW })).resolves.toHaveProperty("postId");
    await expect(createManualPost(db, { title: "가".repeat(100), categoryId: cat.id, productIds: ids, now: NOW })).resolves.toHaveProperty("postId");
  });

  it("rejects a missing category", async () => {
    const cat = await makeCategory();
    const [a, b] = await threeProducts(cat.id);
    await expectFieldError(
      createManualPost(db, { title: "카테고리 없는 글", categoryId: 9999, productIds: [a!.productId, b!.productId], now: NOW }),
      "categoryId",
    );
  });

  it("rejects fewer than 2, more than 5, or duplicate product ids", async () => {
    const cat = await makeCategory();
    const ps = [];
    for (let i = 0; i < 6; i++) ps.push((await makeManualProduct(cat.id, { now: NOW })).productId);
    const base = { title: "상품 개수 확인 글", categoryId: cat.id, now: NOW };
    await expectFieldError(createManualPost(db, { ...base, productIds: [ps[0]!] }), "productIds");
    await expectFieldError(createManualPost(db, { ...base, productIds: [] }), "productIds");
    await expectFieldError(createManualPost(db, { ...base, productIds: ps }), "productIds");
    await expectFieldError(createManualPost(db, { ...base, productIds: [ps[0]!, ps[0]!] }), "productIds");
    await expect(createManualPost(db, { ...base, productIds: ps.slice(0, 5) })).resolves.toHaveProperty("postId");
  });

  it("rejects a missing product", async () => {
    const cat = await makeCategory();
    const a = await makeManualProduct(cat.id, { now: NOW });
    await expectFieldError(
      createManualPost(db, { title: "없는 상품 포함 글", categoryId: cat.id, productIds: [a.productId, 9999], now: NOW }),
      "productIds",
    );
  });

  it("rejects a product never price-checked, unavailable, or without a link", async () => {
    const cat = await makeCategory();
    const ok = await makeManualProduct(cat.id, { now: NOW });
    const base = { title: "조건 미달 상품 글", categoryId: cat.id, now: NOW };

    const [unchecked] = await db
      .insert(schema.products)
      .values({ coupangProductId: "777001", name: "미점검", price: 1000, categoryId: cat.id, lastCheckedAt: null })
      .returning();
    await db.insert(schema.links).values({ productId: unchecked!.id, deeplinkUrl: PARTNERS_URL, subId: "manual" });
    await expectFieldError(createManualPost(db, { ...base, productIds: [ok.productId, unchecked!.id] }), "productIds");

    const unavailable = await makeManualProduct(cat.id, { now: NOW });
    await recheckManualPrice(db, { productId: unavailable.productId, price: 40000, isAvailable: false, now: NOW });
    await expectFieldError(
      createManualPost(db, { ...base, productIds: [ok.productId, unavailable.productId] }),
      "productIds",
    );

    const [noLink] = await db
      .insert(schema.products)
      .values({ coupangProductId: "777002", name: "링크 없음", price: 1000, categoryId: cat.id, lastCheckedAt: NOW })
      .returning();
    await expectFieldError(createManualPost(db, { ...base, productIds: [ok.productId, noLink!.id] }), "productIds");

    expect(await db.select().from(schema.posts)).toHaveLength(0);
  });
});

describe("listCategoryOptions", () => {
  it("returns categories ordered by name with product counts", async () => {
    const kitchen = await makeCategory("주방가전", "kitchen");
    const camping = await makeCategory("캠핑", "camping");
    await makeCategory("가구", "furniture");
    await makeManualProduct(kitchen.id);
    await makeManualProduct(kitchen.id);
    await makeManualProduct(camping.id);

    const options = await listCategoryOptions(db);
    expect(options).toEqual([
      { id: expect.any(Number), name: "가구", slug: "furniture", coupangCategoryId: null, productCount: 0 },
      { id: kitchen.id, name: "주방가전", slug: "kitchen", coupangCategoryId: null, productCount: 2 },
      { id: camping.id, name: "캠핑", slug: "camping", coupangCategoryId: null, productCount: 1 },
    ]);
  });

  it("returns each category's Coupang category id (text) or null", async () => {
    const kitchen = await makeCategory("주방가전", "kitchen");
    await makeCategory("캠핑", "camping");
    await db.update(schema.categories).set({ coupangCategoryId: "1013" }).where(eq(schema.categories.id, kitchen.id));

    const options = await listCategoryOptions(db);
    expect(options).toEqual([
      { id: kitchen.id, name: "주방가전", slug: "kitchen", coupangCategoryId: "1013", productCount: 0 },
      { id: expect.any(Number), name: "캠핑", slug: "camping", coupangCategoryId: null, productCount: 0 },
    ]);
  });

  it("returns an empty list when there are no categories", async () => {
    expect(await listCategoryOptions(db)).toEqual([]);
  });
});
