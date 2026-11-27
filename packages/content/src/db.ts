// DB access for prompts and drafts. Reads products from the DB only; never calls the Coupang API.
import { schema } from "@repo/db";
import { and, asc, desc, eq, inArray, isNotNull, max, ne } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { GuideDraft } from "./draft-schema";
import { isValidSlug } from "./slug";
import { collectText } from "./text";
import type { DraftInput } from "./types";

export type ContentDb = PgDatabase<PgQueryResultHKT, typeof schema>;
export type PostType = (typeof schema.postType.enumValues)[number];

export async function getActivePrompt(
  db: ContentDb,
  postType: PostType,
): Promise<{ id: number; version: number; body: string }> {
  const [row] = await db
    .select({ id: schema.prompts.id, version: schema.prompts.version, body: schema.prompts.body })
    .from(schema.prompts)
    .where(and(eq(schema.prompts.postType, postType), eq(schema.prompts.isActive, true)));
  if (!row) throw new Error(`No active prompt for post type "${postType}"`);
  return row;
}

/** Adds the next version for a post type and makes it the only active one. */
export async function createPromptVersion(
  db: ContentDb,
  postType: PostType,
  body: string,
): Promise<{ version: number }> {
  return db.transaction(async (tx) => {
    const [{ current } = { current: null }] = await tx
      .select({ current: max(schema.prompts.version) })
      .from(schema.prompts)
      .where(eq(schema.prompts.postType, postType));
    const version = (current ?? 0) + 1;
    await tx
      .update(schema.prompts)
      .set({ isActive: false })
      .where(and(eq(schema.prompts.postType, postType), eq(schema.prompts.isActive, true)));
    await tx.insert(schema.prompts).values({ postType, version, body, isActive: true });
    return { version };
  });
}

/** YYYY-MM-DD in Asia/Seoul. */
export function kstDate(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function loadDraftInput(
  db: ContentDb,
  topicId: number,
  opts: { limit?: number } = {},
): Promise<DraftInput> {
  const [topic] = await db.select().from(schema.topics).where(eq(schema.topics.id, topicId));
  if (!topic) throw new Error(`Topic ${topicId} not found`);
  if (topic.categoryId === null) throw new Error(`Topic ${topicId} has no category`);

  const products = await db
    .select()
    .from(schema.products)
        // A product whose price was never checked has no basis date, so it cannot be shown.
    .where(
      and(
        eq(schema.products.categoryId, topic.categoryId),
        eq(schema.products.isAvailable, true),
        isNotNull(schema.products.lastCheckedAt),
      ),
    )
    .orderBy(asc(schema.products.id))
    .limit(opts.limit ?? 5);

  const linkRows = products.length
    ? await db
        .select({ id: schema.links.id, productId: schema.links.productId })
        .from(schema.links)
        .where(inArray(schema.links.productId, products.map((p) => p.id)))
        .orderBy(desc(schema.links.id))
    : [];
  const latestLink = new Map<number, number>();
  for (const l of linkRows) if (!latestLink.has(l.productId)) latestLink.set(l.productId, l.id);

  if (products.length === 0) throw new Error(`Topic ${topicId} has no available, price-checked products`);
  // The basis date shown next to prices is the oldest price check among the chosen products.
  const oldestCheck = Math.min(...products.map((p) => p.lastCheckedAt!.getTime()));

  return {
    topic: { id: topic.id, title: topic.title, keyword: topic.keyword, categoryId: topic.categoryId },
    products: products.map((p) => ({
      productId: p.id,
      name: p.name,
      price: p.price,
      isRocket: p.isRocket,
      triedByMe: p.triedByMe,
      linkId: latestLink.get(p.id) ?? null,
    })),
    priceBasisDate: kstDate(new Date(oldestCheck)),
  };
}

export async function loadExistingPostTexts(
  db: ContentDb,
  opts: { excludePostId?: number } = {},
): Promise<{ postId: number; text: string }[]> {
  const rows = await db
    .select({ id: schema.posts.id, title: schema.posts.title, bodyJson: schema.posts.bodyJson })
    .from(schema.posts)
    .where(opts.excludePostId === undefined ? undefined : ne(schema.posts.id, opts.excludePostId))
    .orderBy(asc(schema.posts.id));
  return rows.map((r) => ({ postId: r.id, text: [r.title, collectText(r.bodyJson)].join("\n") }));
}

/** Saves a generated draft. Always status "draft": review and scheduling happen in the admin (step 5). */
export async function saveDraft(
  db: ContentDb,
  args: { draft: GuideDraft; input: DraftInput; model: string; promptVersion: number; slug: string },
): Promise<{ postId: number }> {
  const { draft, input } = args;
  if (!isValidSlug(args.slug)) throw new Error(`Invalid slug "${args.slug}": use a-z, 0-9 and single hyphens`);
  const byId = new Map(input.products.map((p) => [p.productId, p]));
  return db.transaction(async (tx) => {
    const [post] = await tx
      .insert(schema.posts)
      .values({
        type: "guide",
        slug: args.slug,
        title: draft.title,
        categoryId: input.topic.categoryId,
        topicId: input.topic.id,
        bodyJson: draft,
        status: "draft",
        priceBasisDate: input.priceBasisDate,
        llmModel: args.model,
        promptVersion: args.promptVersion,
      })
      .returning({ id: schema.posts.id });
    await tx.insert(schema.postProducts).values(
      draft.products.map((p, i) => ({
        postId: post!.id,
        productId: p.productId,
        linkId: byId.get(p.productId)?.linkId ?? null,
        rank: i + 1,
        pros: p.pros,
        cons: p.cons,
      })),
    );
    return { postId: post!.id };
  });
}
