// 08:30 KST — for approved topics without a post: search products, make deeplinks, and create a
// post in "products_collected" (the 09:00 job writes the draft). Per topic: 1 search + 1 deeplink.
import { TOPIC_PRICE_MAX, defaultDraftSlug, isValidSlug } from "@repo/content";
import { schema } from "@repo/db";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { createLinks, kstDate, upsertApiProduct } from "./shared";
import type { JobDeps, JobDetail } from "./types";

const PRODUCTS_PER_POST = 5;
/** Fewer cheap products than this and the topic is held instead of becoming a thin post. */
export const MIN_PRODUCTS_PER_POST = 3;

export async function runCollectProducts(
  deps: JobDeps,
  { topicId, maxTopics = 3 }: { topicId?: number; maxTopics?: number } = {},
): Promise<JobDetail> {
  const { db, coupang } = deps;
  const now = deps.now();

  const base = db
    .select({ id: schema.topics.id, title: schema.topics.title, keyword: schema.topics.keyword, categoryId: schema.topics.categoryId, status: schema.topics.status })
    .from(schema.topics)
    .leftJoin(schema.posts, eq(schema.posts.topicId, schema.topics.id));

  let topics;
  if (topicId !== undefined) {
    const [t] = await base.where(eq(schema.topics.id, topicId));
    if (!t) throw new Error(`Topic ${topicId} not found`);
    if (t.status !== "approved") throw new Error(`Topic ${topicId} is not approved`);
    const [existing] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.topicId, topicId));
    topics = existing ? [] : [t];
  } else {
    topics = await base
      .where(and(eq(schema.topics.status, "approved"), isNull(schema.posts.id)))
      // Oldest first (2026-12-20): by score, topics a person approved could wait forever behind
      // newer auto-approved ones. Score only breaks ties.
      .orderBy(asc(schema.topics.createdAt), desc(schema.topics.score), asc(schema.topics.id))
      .limit(maxTopics);
  }

  let products = 0;
  let posts = 0;
  let held = 0;
  for (const topic of topics) {
    const result = await coupang.search(topic.keyword, { limit: 10 });
    // A search often lists one product twice (its options); a post links each product once.
    // 2026-12-21: cheap everyday products only (at most TOPIC_PRICE_MAX).
    const seen = new Set<string>();
    const picks = result.productData
      .filter((p) => {
        if (p.productPrice > TOPIC_PRICE_MAX) return false;
        const id = String(p.productId);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .slice(0, PRODUCTS_PER_POST);
    if (picks.length < MIN_PRODUCTS_PER_POST) {
      // Held, not left approved: the oldest-first queue would otherwise retry it every day.
      await db
        .update(schema.topics)
        .set({ status: "held", scoreReason: `상품 수집 보류: ${TOPIC_PRICE_MAX.toLocaleString("ko-KR")}원 이하 상품이 ${picks.length}개뿐입니다(${MIN_PRODUCTS_PER_POST}개 필요).` })
        .where(eq(schema.topics.id, topic.id));
      held++;
      continue;
    }

    const productIds: number[] = [];
    for (const p of picks) productIds.push(await upsertApiProduct(db, p, { categoryId: topic.categoryId, now }));
    const links = await createLinks(
      db,
      coupang,
      picks.map((p, i) => ({ productId: productIds[i]!, url: p.productUrl })),
      deps.subId,
    );

    let slug = `${defaultDraftSlug(now)}-t${topic.id}`;
    if (!isValidSlug(slug)) slug = `draft-t${topic.id}-${now.getTime()}`;
    // Post and its product rows together: a failure must not leave an empty post behind (it would
    // mark the topic as collected and block the draft queue).
    await db.transaction(async (tx) => {
      const [post] = await tx
        .insert(schema.posts)
        .values({
          type: "guide",
          slug,
          title: topic.title,
          topicId: topic.id,
          categoryId: topic.categoryId,
          bodyJson: {},
          status: "products_collected",
          priceBasisDate: kstDate(now),
        })
        .returning({ id: schema.posts.id });
      await tx.insert(schema.postProducts).values(
        productIds.map((productId, i) => ({
          postId: post!.id,
          productId,
          linkId: links.get(productId) ?? null,
          rank: i + 1,
          pros: [],
          cons: [],
        })),
      );
    });
    products += productIds.length;
    posts++;
  }
  return { topics: topics.length, products, posts, held };
}
