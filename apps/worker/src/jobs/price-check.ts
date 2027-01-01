// 03:00 KST — re-check prices of products shown in published, scheduled and in-review posts (search,
// cached 24h).
import { CoupangApiError, SEARCH_KEYWORD_MAX } from "@repo/coupang";
import { schema } from "@repo/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { refreshBasisDates } from "./shared";
import type { JobDeps, JobDetail } from "./types";

const LIVE: ("published" | "scheduled")[] = ["published", "scheduled"];
/** Waiting for a person: their basis date is kept fresh, but their status never changes here. */
const IN_REVIEW: ("in_review" | "needs_update")[] = ["in_review", "needs_update"];
/** One day before the 7-day basis-date limit; also how often a product not found is tried first again. */
const REVIEW_STALE_MS = 6 * 24 * 60 * 60 * 1000;
/** A change this large sends the post back to review (docs/plan.md 배치 작업 세부 규칙). */
const BIG_CHANGE = 0.1;

/** Product names can be long; Coupang accepts at most 50 characters. Cut at a word boundary, keeping model numbers. */
export function priceCheckKeyword(name: string): string {
  const k = name.trim().replace(/\s+/g, " ");
  if (k.length <= SEARCH_KEYWORD_MAX) return k;
  const head = k.slice(0, SEARCH_KEYWORD_MAX + 1);
  const space = head.lastIndexOf(" ");
  return space > 0 ? head.slice(0, space) : k.slice(0, SEARCH_KEYWORD_MAX);
}

export async function runPriceCheck(deps: JobDeps, { maxProducts = 10 }: { maxProducts?: number } = {}): Promise<JobDetail> {
  const { db, coupang } = deps;
  const now = deps.now();

  // Last time we looked, found or not: a product the search never finds goes to the back of the queue.
  const lastTry = sql`greatest(${schema.products.lastCheckedAt}, ${schema.products.priceCheckMissedAt})`;
  // Posts in review are locked once their basis date is over 7 days old, so their stale products go first.
  const staleBefore = new Date(now.getTime() - REVIEW_STALE_MS).toISOString();
  const urgent = sql`bool_or(${inArray(schema.posts.status, IN_REVIEW)}) and ${lastTry} < ${staleBefore}::timestamptz`;
  const candidates = await db
    .select({
      id: schema.products.id,
      name: schema.products.name,
      price: schema.products.price,
      coupangProductId: schema.products.coupangProductId,
    })
    .from(schema.products)
    .innerJoin(schema.postProducts, eq(schema.postProducts.productId, schema.products.id))
    .innerJoin(schema.posts, eq(schema.posts.id, schema.postProducts.postId))
    .where(inArray(schema.posts.status, [...LIVE, ...IN_REVIEW]))
    .groupBy(schema.products.id)
    .orderBy(sql`case when ${urgent} then 0 else 1 end`, sql`${lastTry} asc nulls first`, asc(schema.products.id))
    .limit(maxProducts);

  let updated = 0;
  let notFound = 0;
  let failed = 0;
  const checkedIds: number[] = [];
  const bigChangeIds: number[] = [];

  const markMissed = (id: number) =>
    db.update(schema.products).set({ priceCheckMissedAt: now }).where(eq(schema.products.id, id));

  for (const product of candidates) {
    let result;
    try {
      result = await coupang.search(priceCheckKeyword(product.name), { limit: 10 });
    } catch (e) {
      // One bad answer must not stop the others (and retrying the whole job wastes calls).
      // A rate-limit deferral still propagates so the job is rescheduled.
      if (!(e instanceof CoupangApiError)) throw e;
      failed++;
      await markMissed(product.id);
      console.warn(`[price-check] product ${product.id}: ${sanitizeError(e)}`);
      continue;
    }
    const hit = result.productData.find((p) => String(p.productId) === product.coupangProductId);
    if (!hit) {
      // Not in the search results is not proof of "sold out": change nothing.
      notFound++;
      await markMissed(product.id);
      continue;
    }
    await db
      .update(schema.products)
      .set({ price: hit.productPrice, lastCheckedAt: now, isAvailable: true, imageUrl: hit.productImage })
      .where(eq(schema.products.id, product.id));
    await db.insert(schema.productPrices).values({ productId: product.id, price: hit.productPrice, checkedAt: now });
    checkedIds.push(product.id);
    if (hit.productPrice !== product.price) {
      updated++;
      if (product.price > 0 && Math.abs(hit.productPrice - product.price) / product.price >= BIG_CHANGE) bigChangeIds.push(product.id);
    }
  }

  // Posts to re-date: live and in-review posts showing a checked product, taken BEFORE flagging so a post sent
  // to needs_update still gets the new basis date (else review stays locked on an old date).
  const redate =
    checkedIds.length > 0
      ? await db
          .selectDistinct({ id: schema.posts.id })
          .from(schema.posts)
          .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
          .where(and(inArray(schema.posts.status, [...LIVE, ...IN_REVIEW]), inArray(schema.postProducts.productId, checkedIds)))
      : [];

  let flagged = 0;
  if (bigChangeIds.length > 0) {
    const affected = await db
      .selectDistinct({ id: schema.posts.id })
      .from(schema.posts)
      .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
      .where(and(inArray(schema.posts.status, LIVE), inArray(schema.postProducts.productId, bigChangeIds)));
    if (affected.length > 0) {
      await db
        .update(schema.posts)
        .set({ status: "needs_update", scheduledAt: null })
        .where(inArray(schema.posts.id, affected.map((a) => a.id)));
      flagged = affected.length;
    }
  }

  await refreshBasisDates(db, redate.map((p) => p.id));

  if (checkedIds.length > 0 || flagged > 0) await deps.revalidate();
  return { checked: candidates.length, updated, notFound, flagged, ...(failed > 0 ? { failed } : {}) };
}

/**
 * No photo of a post's products could be read for its video: looks their addresses up again. Only the
 * photo is changed; prices are left to the nightly check.
 */
export async function refreshProductPhotos({ db, coupang }: Pick<JobDeps, "db" | "coupang">, postId: number): Promise<JobDetail> {
  const products = await db
    .select({ id: schema.products.id, name: schema.products.name, coupangProductId: schema.products.coupangProductId })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(and(eq(schema.postProducts.postId, postId), eq(schema.products.videoImageOptOut, false)))
    .orderBy(asc(schema.postProducts.rank));
  let photos = 0;
  for (const p of products) {
    try {
      const { productData } = await coupang.search(priceCheckKeyword(p.name), { limit: 10 });
      const hit = productData.find((x) => String(x.productId) === p.coupangProductId);
      if (!hit) continue;
      await db.update(schema.products).set({ imageUrl: hit.productImage }).where(eq(schema.products.id, p.id));
      photos++;
    } catch (e) {
      if (!(e instanceof CoupangApiError)) throw e;
      console.warn(`[price-check] photo of product ${p.id}: ${sanitizeError(e)}`);
    }
  }
  return { checked: products.length, photos };
}
