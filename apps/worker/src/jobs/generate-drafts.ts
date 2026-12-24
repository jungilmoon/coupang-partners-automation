// 09:00 KST — write LLM drafts for collected posts, run the checks, and put them in the review
// queue (in_review). The LLM only writes prose: prices and specs stay DB values.
import { fixForbiddenWords, generateDraft, getActivePrompt, loadDraftForReview, type GuideDraft } from "@repo/content";
import { schema, type PostStatus } from "@repo/db";
import { and, asc, eq, exists, inArray, sql } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { runAutoApprove } from "./auto-approve";
import { refreshBasisDates } from "./shared";
import type { JobDeps, JobDetail } from "./types";

const REGENERABLE: PostStatus[] = ["products_collected", "draft", "in_review", "needs_update"];

export async function runGenerateDrafts(
  deps: JobDeps,
  { postId, maxDrafts = 3 }: { postId?: number; maxDrafts?: number } = {},
): Promise<JobDetail> {
  const { db, llm } = deps;
  const now = deps.now();

  let targets: { id: number; type: "guide" | "review" | "deal" }[];
  if (postId !== undefined) {
    const [post] = await db.select({ id: schema.posts.id, type: schema.posts.type, status: schema.posts.status }).from(schema.posts).where(eq(schema.posts.id, postId));
    if (!post) throw new Error(`Post ${postId} not found`);
    if (!REGENERABLE.includes(post.status)) throw new Error(`Post ${postId} cannot be regenerated in status ${post.status}`);
    targets = [post];
  } else {
    targets = await db
      .select({ id: schema.posts.id, type: schema.posts.type })
      .from(schema.posts)
      // A post without products cannot get a draft; picking it would fail every day and, oldest
      // first, keep the posts behind it waiting forever.
      .where(
        and(
          eq(schema.posts.status, "products_collected"),
          exists(db.select({ one: sql`1` }).from(schema.postProducts).where(eq(schema.postProducts.postId, schema.posts.id))),
        ),
      )
      .orderBy(asc(schema.posts.createdAt), asc(schema.posts.id))
      .limit(maxDrafts);
  }

  let generated = 0;
  let failed = 0;
  for (const target of targets) {
    try {
      const view = await loadDraftForReview(db, target.id, { now });
      if (!view) throw new Error(`Post ${target.id} not found`);
      const prompt = await getActivePrompt(db, target.type);
      let draft: GuideDraft;
      let slugSuggestion: string | null;
      try {
        ({ draft, slugSuggestion } = await generateDraft({ llm, prompt, input: view.input }));
      } finally {
        // Every LLM call is logged (also failed ones) for the monthly budget.
        await db.insert(schema.apiUsage).values({ provider: "anthropic", endpoint: "messages", calledAt: now, status: "sent" });
      }

      const fixed = fixForbiddenWords(draft);
      draft = fixed.draft;
      for (const r of fixed.replaced) console.log(`[generate-drafts] post ${target.id}: "${r.from}" → "${r.to}": ${r.sentence}`);

      await db.transaction(async (tx) => {
        await tx
          .update(schema.posts)
          .set({ bodyJson: draft, title: draft.title, status: "in_review", llmModel: llm.model, promptVersion: prompt.version })
          .where(and(eq(schema.posts.id, target.id), inArray(schema.posts.status, REGENERABLE)));
        for (const p of draft.products) {
          await tx
            .update(schema.postProducts)
            .set({ pros: p.pros, cons: p.cons })
            .where(and(eq(schema.postProducts.postId, target.id), eq(schema.postProducts.productId, p.productId)));
        }
      });
      // Replace only the automatic draft- address; a slug a person chose is kept.
      if (slugSuggestion && view.post.slug.startsWith("draft-")) await applySlug(deps, target.id, slugSuggestion);
      await refreshBasisDates(db, [target.id]);
      generated++;
    } catch (e) {
      failed++;
      console.warn(`[generate-drafts] post ${target.id} failed: ${sanitizeError(e)}`);
    }
  }
  // Step 12d: new drafts go straight to the schedule when the review-queue switch is on.
  const autoApproved = generated > 0 ? await runAutoApprove(deps) : null;
  return { generated, failed, ...(autoApproved !== null ? { autoApproved } : {}) };
}

/** Sets the first free slug among base, base-2, base-3, … */
async function applySlug({ db }: JobDeps, postId: number, base: string): Promise<void> {
  for (let n = 1; n <= 50; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [taken] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.slug, slug));
    if (taken && taken.id !== postId) continue;
    await db.update(schema.posts).set({ slug }).where(eq(schema.posts.id, postId));
    return;
  }
}
