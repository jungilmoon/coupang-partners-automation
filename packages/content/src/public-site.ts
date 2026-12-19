// Read-only queries for the reader site. Only `published` posts are ever returned, and every
// price, name and availability comes from the products table (never from LLM text).
import { schema } from "@repo/db";
import { and, asc, count, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { ContentDb } from "./db";
import { DraftValidationError, validateDraft } from "./generate-draft";
import type { DraftInput } from "./types";

export type PublicPostType = "guide" | "review";

export interface PublicProduct {
  productId: number;
  name: string;
  price: number;
  imageUrl: string | null;
  isRocket: boolean;
  isAvailable: boolean;
  linkId: number | null;
  pros: string[];
  cons: string[];
  bestFor: string;
}

export interface PublicPost {
  id: number;
  slug: string;
  type: PublicPostType;
  title: string;
  summary: string;
  criteria: { name: string; description: string }[];
  faq: { q: string; a: string }[];
  publishedAt: Date;
  updatedAt: Date;
  priceBasisDate: string;
  category: { slug: string; name: string } | null;
  products: PublicProduct[];
  comparison: { columns: string[]; rows: { productId: number; name: string; cells: string[] }[] };
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDay = (d: Date | null) => (d ? new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10) : null);
const published = eq(schema.posts.status, "published");

export async function getPublishedPost(
  db: ContentDb,
  { slug, type }: { slug: string; type: PublicPostType },
): Promise<PublicPost | null> {
  const [post] = await db
    .select()
    .from(schema.posts)
    .where(and(eq(schema.posts.slug, slug), eq(schema.posts.type, type), published));
  // A post without a basis date would show prices with no date next to them: never render it.
  if (!post || !post.priceBasisDate) return null;

  const rows = await db
    .select({ pp: schema.postProducts, p: schema.products })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, post.id))
    .orderBy(asc(schema.postProducts.rank));
  const [category] = post.categoryId
    ? await db
        .select({ slug: schema.categories.slug, name: schema.categories.name })
        .from(schema.categories)
        .where(eq(schema.categories.id, post.categoryId))
    : [];

  const input: DraftInput = {
    topic: { id: post.topicId, title: post.title, keyword: "", categoryId: post.categoryId },
    products: rows.map(({ pp, p }) => ({
      productId: p.id,
      name: p.name,
      price: p.price,
      isRocket: p.isRocket,
      triedByMe: p.triedByMe,
      linkId: pp.linkId,
      isAvailable: p.isAvailable,
    })),
    priceBasisDate: post.priceBasisDate ?? "",
  };
  let draft;
  try {
    draft = validateDraft(post.bodyJson, input);
  } catch (e) {
    if (e instanceof DraftValidationError) return null;
    throw e;
  }

  const byId = new Map(rows.map(({ pp, p }) => [p.id, { pp, p }]));
  return {
    id: post.id,
    slug: post.slug,
    type,
    title: post.title,
    summary: draft.summary,
    criteria: draft.criteria,
    faq: draft.faq,
    publishedAt: post.publishedAt ?? post.updatedAt,
    updatedAt: post.updatedAt,
    priceBasisDate: post.priceBasisDate,
    category: category ?? null,
    products: draft.products.map((entry) => {
      const { pp, p } = byId.get(entry.productId)!;
      return {
        productId: p.id,
        name: p.name,
        price: p.price,
        imageUrl: p.imageUrl,
        isRocket: p.isRocket,
        isAvailable: p.isAvailable,
        linkId: pp.linkId,
        pros: entry.pros,
        cons: entry.cons,
        bestFor: entry.bestFor,
      };
    }),
    comparison: {
      columns: draft.comparison.columns,
      rows: draft.comparison.rows.map((r) => ({ productId: r.productId, name: byId.get(r.productId)!.p.name, cells: r.cells })),
    },
  };
}

const listColumns = {
  id: schema.posts.id,
  slug: schema.posts.slug,
  type: schema.posts.type,
  title: schema.posts.title,
  summary: sql<string>`coalesce(${schema.posts.bodyJson}->>'summary', '')`,
  publishedAt: sql<Date>`coalesce(${schema.posts.publishedAt}, ${schema.posts.updatedAt})`.mapWith(schema.posts.publishedAt),
  categorySlug: schema.categories.slug,
  categoryName: schema.categories.name,
};

async function listPosts(db: ContentDb, where: SQL | undefined, limit?: number) {
  const q = db
    .select(listColumns)
    .from(schema.posts)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.posts.categoryId))
    .where(and(published, where))
    .orderBy(desc(sql`coalesce(${schema.posts.publishedAt}, ${schema.posts.updatedAt})`), desc(schema.posts.id));
  return limit ? q.limit(limit) : q;
}

export async function listPublishedPosts(
  db: ContentDb,
  { type, categorySlug, limit }: { type?: PublicPostType; categorySlug?: string; limit?: number } = {},
) {
  return listPosts(
    db,
    and(type ? eq(schema.posts.type, type) : undefined, categorySlug ? eq(schema.categories.slug, categorySlug) : undefined),
    limit,
  );
}

/** Page sizes a reader can pick on /guide (the default is 20). */
export const GUIDE_PAGE_SIZES = [10, 20, 50] as const;
const GUIDE_DEFAULT_PAGE_SIZE = 20;

/**
 * The /guide list: published guides newest first, optionally searched (title or body, DB only —
 * a visitor never triggers a Coupang call), one page at a time. A page past the end shows the last.
 */
export async function pageGuides(db: ContentDb, { q, page = 1, perPage }: { q?: string; page?: number; perPage?: number }) {
  const size = (GUIDE_PAGE_SIZES as readonly number[]).includes(perPage ?? 0) ? perPage! : GUIDE_DEFAULT_PAGE_SIZE;
  const query = (q ?? "").trim().slice(0, 50);
  const pattern = likePattern(query);
  const where = and(
    eq(schema.posts.type, "guide"),
    query ? sql`(${schema.posts.title} ilike ${pattern} or ${schema.posts.bodyJson}::text ilike ${pattern})` : undefined,
  );
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.posts)
    .where(and(published, where))) as [{ n: number }];
  const pageCount = Math.max(1, Math.ceil(n / size));
  const current = Math.min(Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1), pageCount);
  const posts = await db
    .select(listColumns)
    .from(schema.posts)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.posts.categoryId))
    .where(and(published, where))
    .orderBy(desc(sql`coalesce(${schema.posts.publishedAt}, ${schema.posts.updatedAt})`), desc(schema.posts.id))
    .limit(size)
    .offset((current - 1) * size);
  return { posts, total: n, page: current, pageCount, perPage: size, q: query };
}

/** Categories for the menu and home page: only those with a published post (empty ones stay hidden, step 9-6). */
export async function listCategories(db: ContentDb) {
  return db
    .select({
      slug: schema.categories.slug,
      name: schema.categories.name,
      postCount: sql<number>`count(${schema.posts.id})::int`,
    })
    .from(schema.categories)
    .innerJoin(schema.posts, and(eq(schema.posts.categoryId, schema.categories.id), published))
    .groupBy(schema.categories.id)
    .orderBy(asc(schema.categories.id));
}

async function latestLinks(db: ContentDb, productIds: number[]): Promise<Map<number, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await db
    .select({ productId: schema.links.productId, id: sql<number>`max(${schema.links.id})::int` })
    .from(schema.links)
    .where(inArray(schema.links.productId, productIds))
    .groupBy(schema.links.productId);
  return new Map(rows.map((r) => [r.productId, r.id]));
}

export async function getCategoryPage(db: ContentDb, slug: string) {
  const [category] = await db
    .select({ id: schema.categories.id, slug: schema.categories.slug, name: schema.categories.name })
    .from(schema.categories)
    .where(eq(schema.categories.slug, slug));
  if (!category) return null;
  const [posts, products] = await Promise.all([
    listPublishedPosts(db, { categorySlug: slug }),
    db
      .select()
      .from(schema.products)
      .where(
        and(
          eq(schema.products.categoryId, category.id),
          eq(schema.products.isAvailable, true),
          // No basis date → no price on screen, so the product is not listed at all.
          isNotNull(schema.products.lastCheckedAt),
        ),
      )
      .orderBy(asc(schema.products.id))
      .limit(12),
  ]);
  const links = await latestLinks(db, products.map((p) => p.id));
  return {
    category: { slug: category.slug, name: category.name },
    posts,
    // A category without published guides is thin content: the page stays reachable but noindex.
    indexable: posts.length > 0,
    products: products.map((p) => ({
      productId: p.id,
      name: p.name,
      price: p.price,
      isRocket: p.isRocket,
      isAvailable: p.isAvailable,
      linkId: links.get(p.id) ?? null,
      basisDate: kstDay(p.lastCheckedAt)!,
    })),
  };
}

/** LIKE pattern with % and _ taken literally. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function searchPublished(db: ContentDb, q: string, { limit = 20 }: { limit?: number } = {}) {
  const query = q.trim();
  if (query.length < 2) return { posts: [], products: [] };
  const pattern = likePattern(query);

  const [posts, productRows] = await Promise.all([
    listPosts(
      db,
      sql`(${schema.posts.title} ilike ${pattern} or ${schema.posts.bodyJson}::text ilike ${pattern})`,
      limit,
    ),
    db
      .select({
        productId: schema.products.id,
        name: schema.products.name,
        price: schema.products.price,
        categoryName: schema.categories.name,
        lastCheckedAt: schema.products.lastCheckedAt,
      })
      .from(schema.products)
      .leftJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
      .where(
        and(
          sql`${schema.products.name} ilike ${pattern}`,
          eq(schema.products.isAvailable, true),
          isNotNull(schema.products.lastCheckedAt),
        ),
      )
      .orderBy(asc(schema.products.id))
      .limit(limit),
  ]);
  const links = await latestLinks(db, productRows.map((p) => p.productId));
  return {
    posts,
    products: productRows.map(({ lastCheckedAt, ...p }) => ({
      ...p,
      linkId: links.get(p.productId) ?? null,
      basisDate: kstDay(lastCheckedAt)!,
    })),
  };
}

export async function listForSitemap(db: ContentDb): Promise<{ path: string; lastModified: Date }[]> {
  const posts = await db
    .select({ slug: schema.posts.slug, type: schema.posts.type, updatedAt: schema.posts.updatedAt })
    .from(schema.posts)
    .where(and(published, inArray(schema.posts.type, ["guide", "review"])))
    .orderBy(asc(schema.posts.id));
  const categories = await db
    .select({ slug: schema.categories.slug, lastModified: sql<Date>`max(${schema.posts.updatedAt})`.mapWith(schema.posts.updatedAt), n: count(schema.posts.id) })
    .from(schema.categories)
    .innerJoin(schema.posts, and(eq(schema.posts.categoryId, schema.categories.id), published, isNotNull(schema.posts.id)))
    .groupBy(schema.categories.id)
    .orderBy(asc(schema.categories.id));
  return [
    ...posts.map((p) => ({ path: `/${p.type}/${p.slug}`, lastModified: p.updatedAt })),
    ...categories.map((c) => ({ path: `/c/${c.slug}`, lastModified: c.lastModified })),
  ];
}

/** Gold box deals of one KST date (YYYY-MM-DD) for /deals. Prices come from products. */
export async function listDeals(db: ContentDb, date: string) {
  const rows = await db
    .select({
      productId: schema.products.id,
      name: schema.products.name,
      price: schema.products.price,
      imageUrl: schema.products.imageUrl,
      isRocket: schema.products.isRocket,
      isAvailable: schema.products.isAvailable,
      lastCheckedAt: schema.products.lastCheckedAt,
      rank: schema.deals.rank,
    })
    .from(schema.deals)
    .innerJoin(schema.products, eq(schema.products.id, schema.deals.productId))
    .where(
      and(
        eq(schema.deals.dealDate, date),
        eq(schema.products.isAvailable, true),
        isNotNull(schema.products.lastCheckedAt),
      ),
    )
    .orderBy(asc(schema.deals.rank));
  const links = await latestLinks(db, rows.map((r) => r.productId));
  return rows.map(({ lastCheckedAt, ...r }) => ({
    productId: r.productId,
    name: r.name,
    price: r.price,
    imageUrl: r.imageUrl,
    isRocket: r.isRocket,
    isAvailable: r.isAvailable,
    linkId: links.get(r.productId) ?? null,
    rank: r.rank,
    basisDate: kstDay(lastCheckedAt)!,
  }));
}
