// Step 9-2: products and links typed in by an admin before Coupang Open API approval.
// The admin reads the Coupang page and pastes a link made on the Partners site. Nothing here
// fetches Coupang pages (no scraping) and manual products have no image.
import { schema } from "@repo/db";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { isCoupangBestCategoryId } from "./coupang-categories";
import type { ContentDb } from "./db";
import { defaultDraftSlug, isValidSlug } from "./slug";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDate = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

export const MANUAL_SUB_ID = "manual";
const MAX_PRICE = 100_000_000;
/** Same rule as the price-check job: a change this large sends live posts back to review. */
const BIG_CHANGE = 0.1;
const LIVE: ("published" | "scheduled")[] = ["published", "scheduled"];
const BASIS_STATUSES: ("published" | "scheduled" | "products_collected" | "draft" | "in_review" | "needs_update")[] = [
  "published",
  "scheduled",
  "products_collected",
  "draft",
  "in_review",
  "needs_update",
];

export class ManualInputError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = "ManualInputError";
  }
}

function parseHttps(url: string): URL | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return u;
}

const PRODUCT_HOSTS = new Set(["www.coupang.com", "coupang.com", "m.coupang.com"]);

/** Product ID from a Coupang product page URL (https://www.coupang.com/vp/products/123...). */
export function parseCoupangProductId(url: string): string | null {
  const u = parseHttps(url);
  if (!u || !PRODUCT_HOSTS.has(u.hostname.toLowerCase())) return null;
  const m = /^\/vp\/products\/(\d+)\/?$/.exec(u.pathname);
  return m ? m[1]! : null;
}

/** A link made on the Coupang Partners site. A plain product page earns no commission. */
export function isPartnersLink(url: string): boolean {
  const u = parseHttps(url);
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  if (host === "link.coupang.com") return /^\/(a|re)\/./.test(u.pathname);
  if (host === "coupa.ng") return u.pathname.length > 1;
  return false;
}

function checkPrice(price: number): void {
  if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) {
    throw new ManualInputError("price", "가격은 1원 이상 1억 원 이하의 정수(원 단위)로 입력하세요.");
  }
}

async function categoryExists(db: ContentDb, id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  const [row] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.id, id));
  return Boolean(row);
}

/** Validates a Coupang best-category id and that no OTHER category already uses it. */
async function checkCoupangId(db: ContentDb, coupangCategoryId: number | null | undefined, exceptCategoryId?: number): Promise<string | null> {
  if (coupangCategoryId === null || coupangCategoryId === undefined) return null;
  if (!isCoupangBestCategoryId(coupangCategoryId)) {
    throw new ManualInputError("coupangCategoryId", "쿠팡 카테고리 목록에 있는 번호를 골라 주세요.");
  }
  const value = String(coupangCategoryId);
  const [taken] = await db
    .select({ id: schema.categories.id, name: schema.categories.name })
    .from(schema.categories)
    .where(
      exceptCategoryId === undefined
        ? eq(schema.categories.coupangCategoryId, value)
        : and(eq(schema.categories.coupangCategoryId, value), ne(schema.categories.id, exceptCategoryId)),
    );
  if (taken) throw new ManualInputError("coupangCategoryId", `이 쿠팡 카테고리는 이미 "${taken.name}"에 연결돼 있습니다.`);
  return value;
}

export async function createCategory(
  db: ContentDb,
  { name, slug, coupangCategoryId }: { name: string; slug: string; coupangCategoryId?: number | null },
): Promise<{ id: number }> {
  const n = name.trim();
  if (n.length < 1 || n.length > 30) throw new ManualInputError("name", "카테고리 이름은 1~30자로 입력하세요.");
  if (!isValidSlug(slug)) throw new ManualInputError("slug", "주소는 영문 소문자, 숫자, 하이픈으로 3~80자여야 합니다.");
  const [taken] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.slug, slug));
  if (taken) throw new ManualInputError("slug", "이미 쓰고 있는 주소입니다.");
  const coupang = await checkCoupangId(db, coupangCategoryId);
  const [row] = await db
    .insert(schema.categories)
    .values({ name: n, slug, coupangCategoryId: coupang })
    .returning({ id: schema.categories.id });
  return { id: row!.id };
}

/** Links (or with null, unlinks) one of our categories to a Coupang best category. */
export async function setCategoryCoupangId(
  db: ContentDb,
  { categoryId, coupangCategoryId }: { categoryId: number; coupangCategoryId: number | null },
): Promise<void> {
  if (!(await categoryExists(db, categoryId))) throw new ManualInputError("categoryId", "카테고리를 찾을 수 없습니다.");
  const coupang = await checkCoupangId(db, coupangCategoryId, categoryId);
  await db.update(schema.categories).set({ coupangCategoryId: coupang }).where(eq(schema.categories.id, categoryId));
}

export async function listCategoryOptions(db: ContentDb) {
  return db
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      slug: schema.categories.slug,
      coupangCategoryId: schema.categories.coupangCategoryId,
      productCount: sql<number>`(select count(*)::int from "products" p where p."category_id" = "categories"."id")`,
    })
    .from(schema.categories)
    .orderBy(asc(schema.categories.name), asc(schema.categories.id));
}

export async function addManualProduct(
  db: ContentDb,
  input: {
    categoryId: number;
    productUrl: string;
    partnersUrl: string;
    name: string;
    price: number;
    isRocket: boolean;
    subId?: string;
    now?: Date;
  },
): Promise<{ productId: number; linkId: number; created: boolean }> {
  const now = input.now ?? new Date();
  const coupangProductId = parseCoupangProductId(input.productUrl);
  if (!coupangProductId) {
    throw new ManualInputError("productUrl", "쿠팡 상품 페이지 주소(https://www.coupang.com/vp/products/숫자)를 넣으세요.");
  }
  const partnersUrl = input.partnersUrl.trim();
  if (!isPartnersLink(partnersUrl)) {
    throw new ManualInputError("partnersUrl", "파트너스 사이트에서 만든 링크(https://link.coupang.com/a/... 또는 https://coupa.ng/...)를 넣으세요.");
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 200) throw new ManualInputError("name", "상품명은 2~200자로 입력하세요.");
  checkPrice(input.price);
  if (!(await categoryExists(db, input.categoryId))) throw new ManualInputError("categoryId", "카테고리를 골라 주세요.");

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.products.id, source: schema.products.source })
      .from(schema.products)
      .where(eq(schema.products.coupangProductId, coupangProductId));
    // An API product keeps API prices (price-check job); a hand-typed price must not overwrite it.
    if (existing && existing.source !== "manual") {
      throw new ManualInputError("productUrl", "이 상품은 이미 쿠팡 API로 받은 상품입니다. 가격은 가격 점검 작업이 갱신합니다.");
    }
    const values = { name, price: input.price, isRocket: input.isRocket, isAvailable: true, lastCheckedAt: now };
    let productId: number;
    if (existing) {
      productId = existing.id;
      await tx
        .update(schema.products)
        .set({ ...values, categoryId: sql`coalesce(${schema.products.categoryId}, ${input.categoryId})` })
        .where(eq(schema.products.id, productId));
    } else {
      const [row] = await tx
        .insert(schema.products)
        .values({ coupangProductId, categoryId: input.categoryId, imageUrl: null, source: "manual", ...values })
        .returning({ id: schema.products.id });
      productId = row!.id;
    }
    await tx.insert(schema.productPrices).values({ productId, price: input.price, checkedAt: now });

    const [sameLink] = await tx
      .select({ id: schema.links.id })
      .from(schema.links)
      .where(and(eq(schema.links.productId, productId), eq(schema.links.deeplinkUrl, partnersUrl)));
    let linkId = sameLink?.id;
    if (linkId === undefined) {
      const [row] = await tx
        .insert(schema.links)
        .values({ productId, deeplinkUrl: partnersUrl, subId: input.subId ?? MANUAL_SUB_ID, createdAt: now })
        .returning({ id: schema.links.id });
      linkId = row!.id;
    }
    return { productId, linkId, created: !existing };
  });
}

/**
 * The plain (non-affiliate) Coupang page of a product, for the admin to read the current price.
 * API links carry the option (itemId, vendorItemId); without it Coupang may show another option's price.
 */
export function coupangPageUrl(coupangProductId: string, deeplinkUrl?: string | null): string | null {
  if (!/^\d+$/.test(coupangProductId)) return null;
  const url = new URL(`https://www.coupang.com/vp/products/${coupangProductId}`);
  const link = deeplinkUrl && URL.canParse(deeplinkUrl) ? new URL(deeplinkUrl).searchParams : null;
  if (link?.get("pageKey") === coupangProductId) {
    for (const key of ["itemId", "vendorItemId"]) {
      const v = link.get(key);
      if (v && /^\d+$/.test(v)) url.searchParams.set(key, v);
    }
  }
  return url.toString();
}

/** price_basis_date = KST date of the oldest last_checked_at among a post's products. */
async function refreshBasisDates(db: ContentDb, postIds: number[]): Promise<void> {
  if (postIds.length === 0) return;
  const rows = await db
    .select({
      postId: schema.postProducts.postId,
      oldest: sql<Date | null>`min(${schema.products.lastCheckedAt})`.mapWith(schema.products.lastCheckedAt),
      missing: sql<number>`count(*) filter (where ${schema.products.lastCheckedAt} is null)::int`,
    })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(inArray(schema.postProducts.postId, postIds))
    .groupBy(schema.postProducts.postId);
  for (const r of rows) {
    if (!r.oldest || Number(r.missing) > 0) continue;
    await db
      .update(schema.posts)
      .set({ priceBasisDate: kstDate(r.oldest) })
      .where(and(eq(schema.posts.id, r.postId), inArray(schema.posts.status, BASIS_STATUSES)));
  }
}

/**
 * A person typed in the price they saw on the Coupang page. For manual products this is the only
 * price update; for API products it covers what the 03:00 price check cannot find by search.
 */
export async function recheckManualPrice(
  db: ContentDb,
  { productId, price, isAvailable = true, now = new Date() }: { productId: number; price: number; isAvailable?: boolean; now?: Date },
): Promise<{ flaggedPosts: number }> {
  const [product] = Number.isInteger(productId)
    ? await db
        .select({ id: schema.products.id, price: schema.products.price })
        .from(schema.products)
        .where(eq(schema.products.id, productId))
    : [];
  if (!product) throw new ManualInputError("productId", "상품을 찾을 수 없습니다.");
  checkPrice(price);

  return db.transaction(async (tx) => {
    await tx.update(schema.products).set({ price, lastCheckedAt: now, isAvailable }).where(eq(schema.products.id, productId));
    await tx.insert(schema.productPrices).values({ productId, price, checkedAt: now });

    const bigChange = product.price > 0 && Math.abs(price - product.price) / product.price >= BIG_CHANGE;
    let flaggedPosts = 0;
    if (bigChange || !isAvailable) {
      const affected = await tx
        .selectDistinct({ id: schema.posts.id })
        .from(schema.posts)
        .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
        .where(and(inArray(schema.posts.status, LIVE), eq(schema.postProducts.productId, productId)));
      if (affected.length > 0) {
        await tx
          .update(schema.posts)
          .set({ status: "needs_update", scheduledAt: null })
          .where(inArray(schema.posts.id, affected.map((a) => a.id)));
        flaggedPosts = affected.length;
      }
    }

    const posts = await tx
      .selectDistinct({ id: schema.posts.id })
      .from(schema.posts)
      .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
      .where(and(inArray(schema.posts.status, BASIS_STATUSES), eq(schema.postProducts.productId, productId)));
    await refreshBasisDates(tx as unknown as ContentDb, posts.map((p) => p.id));
    return { flaggedPosts };
  });
}

export async function createManualPost(
  db: ContentDb,
  input: { title: string; categoryId: number; productIds: number[]; topicId?: number; now?: Date },
): Promise<{ postId: number }> {
  const now = input.now ?? new Date();
  const title = input.title.trim();
  if (title.length < 5 || title.length > 100) throw new ManualInputError("title", "글 제목은 5~100자로 입력하세요.");
  if (!(await categoryExists(db, input.categoryId))) throw new ManualInputError("categoryId", "카테고리를 골라 주세요.");

  const ids = input.productIds;
  if (ids.length < 2 || ids.length > 5 || new Set(ids).size !== ids.length || ids.some((id) => !Number.isInteger(id))) {
    throw new ManualInputError("productIds", "상품은 서로 다른 2~5개를 골라 주세요.");
  }
  const products = await db
    .select({ id: schema.products.id, lastCheckedAt: schema.products.lastCheckedAt, isAvailable: schema.products.isAvailable })
    .from(schema.products)
    .where(inArray(schema.products.id, ids));
  if (products.length !== ids.length) throw new ManualInputError("productIds", "없는 상품이 들어 있습니다.");
  if (products.some((p) => !p.lastCheckedAt || !p.isAvailable)) {
    throw new ManualInputError("productIds", "가격을 확인하지 않았거나 품절인 상품은 글에 넣을 수 없습니다.");
  }
  const links = await db
    .select({ id: schema.links.id, productId: schema.links.productId })
    .from(schema.links)
    .where(inArray(schema.links.productId, ids))
    .orderBy(desc(schema.links.createdAt), desc(schema.links.id));
  const newestLink = new Map<number, number>();
  for (const l of links) if (!newestLink.has(l.productId)) newestLink.set(l.productId, l.id);
  if (ids.some((id) => !newestLink.has(id))) throw new ManualInputError("productIds", "파트너스 링크가 없는 상품이 들어 있습니다.");

  if (input.topicId !== undefined) {
    const [topic] = Number.isInteger(input.topicId)
      ? await db.select({ id: schema.topics.id }).from(schema.topics).where(eq(schema.topics.id, input.topicId))
      : [];
    if (!topic) throw new ManualInputError("topicId", "주제를 찾을 수 없습니다.");
    const [used] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.topicId, input.topicId));
    if (used) throw new ManualInputError("topicId", "이 주제로 만든 글이 이미 있습니다.");
  }

  const oldest = products.reduce((min, p) => (p.lastCheckedAt! < min ? p.lastCheckedAt! : min), products[0]!.lastCheckedAt!);

  return db.transaction(async (tx) => {
    // draft-<timestamp>-m<n>: unique even for two posts created at the same instant.
    const base = `${defaultDraftSlug(now)}-m`;
    const [{ count }] = (await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.posts)
      .where(sql`${schema.posts.slug} like ${base + "%"}`)) as [{ count: number }];
    let n = Number(count) + 1;
    let slug = `${base}${n}`;
    while ((await tx.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.slug, slug))).length > 0) {
      slug = `${base}${++n}`;
    }
    if (!isValidSlug(slug)) slug = `draft-m${now.getTime()}-${n}`;

    const [post] = await tx
      .insert(schema.posts)
      .values({
        type: "guide",
        slug,
        title,
        categoryId: input.categoryId,
        topicId: input.topicId ?? null,
        bodyJson: {},
        status: "products_collected",
        priceBasisDate: kstDate(oldest),
      })
      .returning({ id: schema.posts.id });
    await tx.insert(schema.postProducts).values(
      ids.map((productId, i) => ({
        postId: post!.id,
        productId,
        linkId: newestLink.get(productId)!,
        rank: i + 1,
        pros: [],
        cons: [],
      })),
    );
    return { postId: post!.id };
  });
}
