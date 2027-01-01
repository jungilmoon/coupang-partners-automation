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

/**
 * True for a product URL the Coupang API already returned as our tracked partner link
 * (https://link.coupang.com/re/... with lptag and our subid). The deeplink API refuses to convert
 * these ("url convert failed"), and they need no conversion.
 */
export function isTrackedPartnerUrl(url: string, subId: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.hostname === "link.coupang.com" &&
    u.pathname.startsWith("/re/") &&
    !!u.searchParams.get("lptag") &&
    u.searchParams.get("subid") === subId
  );
}

/**
 * Inserts a links row per product and returns productId → linkId. API partner links tagged with
 * our Sub ID are stored as they are; other URLs go through deeplink calls of DEEPLINK_URL_MAX.
 */
export async function createLinks(
  db: ContentDb,
  coupang: { deeplink(urls: string[]): Promise<{ originalUrl: string; shortenUrl: string }[]> },
  items: { productId: number; url: string }[],
  subId: string,
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const insert = async (productId: number, deeplinkUrl: string) => {
    const [row] = await db.insert(schema.links).values({ productId, deeplinkUrl, subId }).returning({ id: schema.links.id });
    out.set(productId, row!.id);
  };

  const toConvert: typeof items = [];
  for (const item of items) {
    if (isTrackedPartnerUrl(item.url, subId)) await insert(item.productId, item.url);
    else toConvert.push(item);
  }
  for (let start = 0; start < toConvert.length; start += DEEPLINK_URL_MAX) {
    const batch = toConvert.slice(start, start + DEEPLINK_URL_MAX);
    const links = await coupang.deeplink(batch.map((i) => i.url));
    const byOriginal = new Map(links.map((l) => [l.originalUrl, l.shortenUrl]));
    for (const [i, item] of batch.entries()) {
      const deeplinkUrl = byOriginal.get(item.url) ?? links[i]?.shortenUrl;
      if (deeplinkUrl) await insert(item.productId, deeplinkUrl);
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

/**
 * How a video is named to the operator: the number of /admin/videos/<number>, the title and the code
 * (2027-01-01). Never throws: a notice must not fail the job it is about. Post ids are shown nowhere in the admin lists, so a post without a video has its title only.
 */
export async function videoLabel(db: ContentDb, by: { videoId?: number; postId?: number; socialPostId?: number }): Promise<string> {
  const { posts, videos } = schema;
  const where = by.videoId !== undefined ? eq(videos.id, by.videoId) : by.postId !== undefined ? eq(posts.id, by.postId) : by.socialPostId !== undefined ? sql`${videos.id} = (select video_id from social_posts where id = ${by.socialPostId})` : null;
  const [row] = where ? await db.select({ id: videos.id, code: videos.code, title: posts.title }).from(posts).leftJoin(videos, eq(videos.postId, posts.id)).where(where).catch(() => []) : [];
  if (!row) return by.videoId !== undefined ? `영상 ${by.videoId}번` : by.socialPostId !== undefined ? "영상" : "글";
  const title = [...row.title].slice(0, 24).join("");
  return row.id === null ? `"${title}" 글` : `영상 ${row.id}번 ${title}(${row.code})`;
}
