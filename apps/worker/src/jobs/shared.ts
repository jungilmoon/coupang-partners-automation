// Helpers shared by the jobs. Product data comes only from Coupang API responses.
import type { ContentDb } from "@repo/content";
import { DEEPLINK_URL_MAX, type CoupangProduct } from "@repo/coupang";
import { schema } from "@repo/db";
import { and, eq, inArray, sql } from "drizzle-orm";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** YYYY-MM-DD in Asia/Seoul. */
export const kstDate = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

/** yyyyMMdd in Asia/Seoul (Coupang report format). */
export const kstCompact = (d: Date) => kstDate(d).replace(/-/g, "");

/**
 * Inserts or updates a product from an API response (price, image URL from the API only) and
 * appends a price history row. Returns the products.id.
 */
export async function upsertApiProduct(
  db: ContentDb,
  p: CoupangProduct,
  { categoryId, now }: { categoryId: number | null; now: Date },
): Promise<number> {
  const coupangProductId = String(p.productId);
  const values = {
    name: p.productName,
    price: p.productPrice,
    imageUrl: p.productImage,
    isRocket: p.isRocket,
    isAvailable: true,
    lastCheckedAt: now,
  };
  const [row] = await db
    .insert(schema.products)
    .values({ coupangProductId, categoryId, ...values })
    .onConflictDoUpdate({
      target: schema.products.coupangProductId,
      // Keep an existing category; fill it when it was empty.
      set: { ...values, categoryId: sql`coalesce(${schema.products.categoryId}, ${categoryId})` },
    })
    .returning({ id: schema.products.id });
  await db.insert(schema.productPrices).values({ productId: row!.id, price: p.productPrice, checkedAt: now });
  return row!.id;
}

/** Deeplink calls in batches of DEEPLINK_URL_MAX; inserts a links row per product. Returns productId → linkId. */
export async function createLinks(
  db: ContentDb,
  coupang: { deeplink(urls: string[]): Promise<{ originalUrl: string; shortenUrl: string }[]> },
  items: { productId: number; url: string }[],
  subId: string,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (items.length === 0) return out;
  for (let start = 0; start < items.length; start += DEEPLINK_URL_MAX) {
    const batch = items.slice(start, start + DEEPLINK_URL_MAX);
    const links = await coupang.deeplink(batch.map((i) => i.url));
    const byOriginal = new Map(links.map((l) => [l.originalUrl, l.shortenUrl]));
    for (const [i, item] of batch.entries()) {
      const deeplinkUrl = byOriginal.get(item.url) ?? links[i]?.shortenUrl;
      if (!deeplinkUrl) continue;
      const [row] = await db
        .insert(schema.links)
        .values({ productId: item.productId, deeplinkUrl, subId })
        .returning({ id: schema.links.id });
      out.set(item.productId, row!.id);
    }
  }
  return out;
}

/**
 * price_basis_date = KST date of the oldest last_checked_at among a post's products, so the date
 * next to prices is never newer than the oldest price actually shown.
 */
export async function refreshBasisDates(db: ContentDb, postIds: number[]): Promise<void> {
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
    if (!r.oldest || Number(r.missing) > 0) continue; // an unchecked product keeps the old date
    await db
      .update(schema.posts)
      .set({ priceBasisDate: kstDate(r.oldest) })
      .where(and(eq(schema.posts.id, r.postId), inArray(schema.posts.status, ["published", "scheduled", "products_collected", "draft", "in_review", "needs_update"])));
  }
}
