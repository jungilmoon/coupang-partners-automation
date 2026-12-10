// 03:00 KST — re-check prices of products shown in published/scheduled posts (search, cached 24h).
import { CoupangApiError, SEARCH_KEYWORD_MAX } from "@repo/coupang";
import { schema } from "@repo/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { refreshBasisDates } from "./shared";
import type { JobDeps, JobDetail } from "./types";

const LIVE: ("published" | "scheduled")[] = ["published", "scheduled"];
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

  const candidates = await db
    .selectDistinct({
      id: schema.products.id,
      name: schema.products.name,
      price: schema.products.price,
      coupangProductId: schema.products.coupangProductId,
      lastCheckedAt: schema.products.lastCheckedAt,
    })
    .from(schema.products)
    .innerJoin(schema.postProducts, eq(schema.postProducts.productId, schema.products.id))
    .innerJoin(schema.posts, eq(schema.posts.id, schema.postProducts.postId))
    .where(inArray(schema.posts.status, LIVE))
    .orderBy(sql`${schema.products.lastCheckedAt} asc nulls first`, asc(schema.products.id))
    .limit(maxProducts);

  let updated = 0;
  let notFound = 0;
  let failed = 0;
  const checkedIds: number[] = [];
  const bigChangeIds: number[] = [];

  for (const product of candidates) {
    let result;
    try {
      result = await coupang.search(priceCheckKeyword(product.name), { limit: 10 });
    } catch (e) {
      // One bad answer must not stop the others (and retrying the whole job wastes calls).
      // A rate-limit deferral still propagates so the job is rescheduled.
      if (!(e instanceof CoupangApiError)) throw e;
      failed++;
      console.warn(`[price-check] product ${product.id}: ${sanitizeError(e)}`);
      continue;
    }
    const hit = result.productData.find((p) => String(p.productId) === product.coupangProductId);
    if (!hit) {
      // Not in the search results is not proof of "sold out": change nothing.
      notFound++;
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

  // Posts to re-date: live posts showing a checked product, taken BEFORE flagging so a post sent
  // to needs_update still gets the new basis date (else review stays locked on an old date).
  const redate =
    checkedIds.length > 0
      ? await db
          .selectDistinct({ id: schema.posts.id })
          .from(schema.posts)
          .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
          .where(and(inArray(schema.posts.status, LIVE), inArray(schema.postProducts.productId, checkedIds)))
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
