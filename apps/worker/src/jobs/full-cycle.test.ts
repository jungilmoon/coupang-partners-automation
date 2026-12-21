// Step 7 acceptance: approved topic → products → AI draft → human approval → scheduled publish,
// all in mock mode (fixtures, fake LLM), calling the handlers directly (no Redis).
import {
  allChecksPassed,
  approveDraft,
  getPublishedPost,
  listForSitemap,
  loadDraftForReview,
  setTopicStatus,
} from "@repo/content";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { NOW, NOW_KST_DATE, createSeededDb, fakeLlm, makeDeps, postById } from "../test-helpers";
import { runCollectProducts, runGenerateDrafts, runPublishScheduled } from "./index";

const DEHUMIDIFIER_TOPIC = 4;

describe("ACCEPTANCE: full cycle in mock mode", () => {
  it("takes an approved topic all the way to a published guide on the reader site", async () => {
    const db = await createSeededDb();
    await setTopicStatus(db, DEHUMIDIFIER_TOPIC, "approved");

    // 08:30 collect
    const collected = await runCollectProducts(makeDeps(db));
    expect(collected).toEqual({ topics: 1, products: 3, posts: 1, held: 0 });
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.topicId, DEHUMIDIFIER_TOPIC));
    expect(post?.status).toBe("products_collected");

    // 09:00 draft
    const generated = await runGenerateDrafts(makeDeps(db, { llm: fakeLlm({ slug: "full-cycle-buying-guide" }) }));
    expect(generated).toEqual({ generated: 1, failed: 0 });
    const drafted = await postById(db, post!.id);
    expect(drafted.status).toBe("in_review");
    expect(drafted.priceBasisDate).toBe(NOW_KST_DATE);

    const view = await loadDraftForReview(db, post!.id, { now: NOW });
    expect(view?.checks).toHaveLength(5);
    expect(view?.checks.filter((c) => !c.passed)).toEqual([]);
    expect(allChecksPassed(view!.checks)).toBe(true);
    expect(view?.canApprove).toBe(true);

    // Human approval
    const { scheduledAt } = await approveDraft(db, post!.id, { reviewer: "e", now: NOW });
    expect((await postById(db, post!.id)).status).toBe("scheduled");

    // Scheduled publish, one minute after the slot
    const publishDeps = makeDeps(db, { now: new Date(scheduledAt.getTime() + 60_000) });
    const published = await runPublishScheduled(publishDeps);
    expect(published).toEqual({ published: 1, flagged: 0, skipped: 0 });
    expect(publishDeps.revalidate).toHaveBeenCalledTimes(1);

    const final = await postById(db, post!.id);
    expect(final.status).toBe("published");
    const page = await getPublishedPost(db, { slug: final.slug, type: "guide" });
    expect(page).not.toBeNull();
    expect(page!.products).toHaveLength(3);
    expect(page!.products.every((p) => p.linkId !== null)).toBe(true);
    expect((await listForSitemap(db)).map((e) => e.path)).toContain(`/guide/${final.slug}`);
  });
});
