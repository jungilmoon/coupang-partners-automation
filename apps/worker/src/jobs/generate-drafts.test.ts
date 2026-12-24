// 09:00 KST: products_collected posts → LLM draft (DB facts only) → checks → in_review.
import { GuideDraftSchema, isValidSlug, loadDraftForReview } from "@repo/content";
import { schema } from "@repo/db";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  NOW,
  SEED_BASIS_DATE,
  apiUsageCount,
  createSeededDb,
  fakeLlm,
  insertCollectedPost,
  makeDeps,
  postById,
  postBySlug,
  schedulePost,
  type TestDb,
} from "../test-helpers";
import { runGenerateDrafts } from "./index";

const DEHUMIDIFIER_TOPIC = 4; // living

async function postProducts(db: TestDb, postId: number) {
  return db
    .select()
    .from(schema.postProducts)
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(schema.postProducts.rank));
}

describe("runGenerateDrafts", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  describe("one collected post", () => {
    let postId: number;
    let llm: ReturnType<typeof fakeLlm>;
    let detail: Record<string, number>;

    beforeEach(async () => {
      postId = await insertCollectedPost(db, {
        slug: "dehumidifier-guide",
        title: "제습기 고르는 법",
        topicId: DEHUMIDIFIER_TOPIC,
        categorySlug: "living",
      });
      llm = fakeLlm();
      detail = await runGenerateDrafts(makeDeps(db, { llm }));
    });

    it("reports one generated draft and no failures", () => {
      expect(detail).toEqual({ generated: 1, failed: 0 });
      expect(llm.calls).toHaveLength(1);
    });

    it("sends only DB facts to the LLM (the topic keyword and the post's products)", () => {
      expect(llm.calls[0]).toContain("제습기");
      expect(llm.calls[0]).toContain("제습기 10L");
    });

    it("stores the validated draft and moves the post to in_review", async () => {
      const post = await postById(db, postId);
      expect(post.status).toBe("in_review");
      const draft = GuideDraftSchema.parse(post.bodyJson);
      expect(post.title).toBe(draft.title);
      expect(post.llmModel).toBe("fake-llm");
      expect(post.promptVersion).toBe(1); // seed guide prompt v1 is active
      expect(post.slug).toBe("dehumidifier-guide");
      expect(isValidSlug(post.slug)).toBe(true);
    });

    it("sets the basis date to the oldest price check of its products (KST)", async () => {
      // Seed products were checked 2026-11-25 09:00 KST.
      expect((await postById(db, postId)).priceBasisDate).toBe(SEED_BASIS_DATE);
    });

    it("copies pros and cons into post_products", async () => {
      const draft = GuideDraftSchema.parse((await postById(db, postId)).bodyJson);
      const rows = await postProducts(db, postId);
      for (const row of rows) {
        const entry = draft.products.find((p) => p.productId === row.productId)!;
        expect(row.pros).toEqual(entry.pros);
        expect(row.cons).toEqual(entry.cons);
      }
    });

    it("logs every LLM call in api_usage as provider anthropic", async () => {
      expect(await apiUsageCount(db, { provider: "anthropic" })).toBe(1);
    });

    it("leaves a draft the review screen can show with all 5 checks", async () => {
      const view = await loadDraftForReview(db, postId, { now: NOW });
      expect(view?.draft).not.toBeNull();
      expect(view?.draftError).toBeNull();
      expect(view?.checks).toHaveLength(5);
    });

    it("does not pick up the post again on the next run", async () => {
      const again = await runGenerateDrafts(makeDeps(db, { llm }));
      expect(again).toEqual({ generated: 0, failed: 0 });
    });
  });

  it("replaces a forbidden word that has a safe substitute before saving", async () => {
    const id = await insertCollectedPost(db, { slug: "dehumidifier-guide", title: "제습기 고르는 법", topicId: DEHUMIDIFIER_TOPIC, categorySlug: "living" });
    const base = fakeLlm();
    const complete: typeof base.complete = async (args) => ({ ...((await base.complete(args)) as object), summary: "크면 무조건 좋은 것은 아닙니다." });
    await runGenerateDrafts(makeDeps(db, { llm: { ...base, complete } }));
    expect(GuideDraftSchema.parse((await postById(db, id)).bodyJson).summary).toBe("크면 항상 좋은 것은 아닙니다.");
    expect((await loadDraftForReview(db, id, { now: NOW }))?.checks.find((c) => c.id === "forbidden_words")?.passed).toBe(true);
  });

  describe("slug suggestion", () => {
    it("replaces an automatic draft- slug with the LLM's English suggestion", async () => {
      const id = await insertCollectedPost(db, { slug: "draft-20261127000000000-t4", title: "제습기 고르는 법", topicId: DEHUMIDIFIER_TOPIC, categorySlug: "living" });
      await runGenerateDrafts(makeDeps(db, { llm: fakeLlm({ slug: "dehumidifier-buying-guide" }) }));
      expect((await postById(db, id)).slug).toBe("dehumidifier-buying-guide");
    });

    it("adds -2 when the suggested slug is already taken", async () => {
      const a = await insertCollectedPost(db, { slug: "draft-20261127000000001-t4", title: "제습기 고르는 법", categorySlug: "living" });
      const b = await insertCollectedPost(db, { slug: "draft-20261127000000002-t5", title: "제습기 고르는 법", categorySlug: "living" });
      await runGenerateDrafts(makeDeps(db, { llm: fakeLlm({ slug: "dehumidifier-buying-guide" }) }));
      const slugs = [(await postById(db, a)).slug, (await postById(db, b)).slug].sort();
      expect(slugs).toEqual(["dehumidifier-buying-guide", "dehumidifier-buying-guide-2"]);
    });

    it("keeps a slug a person already chose (not draft-)", async () => {
      const id = await insertCollectedPost(db, { slug: "my-dehumidifier-picks", title: "제습기 고르는 법", categorySlug: "living" });
      await runGenerateDrafts(makeDeps(db, { llm: fakeLlm({ slug: "dehumidifier-buying-guide" }) }));
      expect((await postById(db, id)).slug).toBe("my-dehumidifier-picks");
    });

    it("keeps the draft- slug when the LLM gives no usable suggestion (approval then asks for one)", async () => {
      const id = await insertCollectedPost(db, { slug: "draft-20261127000000003-t4", title: "제습기 고르는 법", categorySlug: "living" });
      await runGenerateDrafts(makeDeps(db, { llm: fakeLlm({ slug: "제습기" }) }));
      expect((await postById(db, id)).slug).toBe("draft-20261127000000003-t4");
    });
  });

  it("does not touch draft or in_review posts by default", async () => {
    const draftBefore = await postBySlug(db, "wireless-earbuds-guide");
    const reviewBefore = await postBySlug(db, "winter-camping-guide");
    const detail = await runGenerateDrafts(makeDeps(db));
    expect(detail).toEqual({ generated: 0, failed: 0 });
    expect((await postBySlug(db, "wireless-earbuds-guide")).bodyJson).toEqual(draftBefore.bodyJson);
    expect((await postBySlug(db, "winter-camping-guide")).bodyJson).toEqual(reviewBefore.bodyJson);
  });

  it("generates at most maxDrafts (default 3), oldest first", async () => {
    const ids: number[] = [];
    for (const [i, slug] of ["collected-a", "collected-b", "collected-c", "collected-d"].entries()) {
      ids.push(
        await insertCollectedPost(db, {
          slug,
          title: `수집된 글 ${slug}`,
          categorySlug: "living",
          createdAt: new Date(NOW.getTime() - (10 - i) * 3_600_000),
        }),
      );
    }
    const detail = await runGenerateDrafts(makeDeps(db));
    expect(detail).toEqual({ generated: 3, failed: 0 });
    expect((await postById(db, ids[0]!)).status).toBe("in_review");
    expect((await postById(db, ids[1]!)).status).toBe("in_review");
    expect((await postById(db, ids[2]!)).status).toBe("in_review");
    expect((await postById(db, ids[3]!)).status).toBe("products_collected");
  });

  it("honours a smaller maxDrafts", async () => {
    await insertCollectedPost(db, { slug: "collected-a", title: "수집 A", categorySlug: "living" });
    await insertCollectedPost(db, { slug: "collected-b", title: "수집 B", categorySlug: "kitchen" });
    const detail = await runGenerateDrafts(makeDeps(db), { maxDrafts: 1 });
    expect(detail.generated).toBe(1);
  });

  it("counts a failing LLM call, leaves that post unchanged and still processes the others", async () => {
    const failing = await insertCollectedPost(db, {
      slug: "collected-kitchen",
      title: "주방 수집",
      categorySlug: "kitchen",
      createdAt: new Date(NOW.getTime() - 2 * 3_600_000),
    });
    const ok = await insertCollectedPost(db, {
      slug: "collected-living",
      title: "생활 수집",
      categorySlug: "living",
      createdAt: new Date(NOW.getTime() - 3_600_000),
    });
    // Kitchen products include "에어프라이어 5L".
    const llm = fakeLlm({ failWhen: (user) => user.includes("에어프라이어 5L") });

    const detail = await runGenerateDrafts(makeDeps(db, { llm }));

    expect(detail).toEqual({ generated: 1, failed: 1 });
    const failed = await postById(db, failing);
    expect(failed.status).toBe("products_collected");
    expect(failed.bodyJson).toEqual({});
    expect(failed.llmModel).toBeNull();
    expect((await postById(db, ok)).status).toBe("in_review");
    // Both calls were made, so both are logged.
    expect(await apiUsageCount(db, { provider: "anthropic" })).toBe(2);
  });

  describe("with postId (regenerate button)", () => {
    it("regenerates an in_review post and keeps it in review", async () => {
      const post = await postBySlug(db, "winter-camping-guide");
      const detail = await runGenerateDrafts(makeDeps(db), { postId: post.id });
      expect(detail).toEqual({ generated: 1, failed: 0 });
      const after = await postById(db, post.id);
      expect(after.status).toBe("in_review");
      expect(after.llmModel).toBe("fake-llm");
      expect(after.slug).toBe("winter-camping-guide");
      expect(after.bodyJson).not.toEqual(post.bodyJson);
    });

    it("regenerates a draft or needs_update post into in_review", async () => {
      const draft = await postBySlug(db, "wireless-earbuds-guide");
      await runGenerateDrafts(makeDeps(db), { postId: draft.id });
      expect((await postById(db, draft.id)).status).toBe("in_review");

      const camping = await postBySlug(db, "winter-camping-guide");
      await db.update(schema.posts).set({ status: "needs_update" }).where(eq(schema.posts.id, camping.id));
      await runGenerateDrafts(makeDeps(db), { postId: camping.id });
      expect((await postById(db, camping.id)).status).toBe("in_review");
    });

    it("only touches that post", async () => {
      const collected = await insertCollectedPost(db, { slug: "collected-a", title: "수집 A", categorySlug: "living" });
      const camping = await postBySlug(db, "winter-camping-guide");
      await runGenerateDrafts(makeDeps(db), { postId: camping.id });
      expect((await postById(db, collected)).status).toBe("products_collected");
    });

    it("refuses published posts", async () => {
      const post = await postBySlug(db, "air-fryer-guide");
      await expect(runGenerateDrafts(makeDeps(db), { postId: post.id })).rejects.toThrow();
      const after = await postById(db, post.id);
      expect(after.status).toBe("published");
      expect(after.bodyJson).toEqual(post.bodyJson);
    });

    it("refuses scheduled posts", async () => {
      const post = await postBySlug(db, "wireless-earbuds-guide");
      await schedulePost(db, post.id, new Date("2026-11-28T01:00:00Z"));
      await expect(runGenerateDrafts(makeDeps(db), { postId: post.id })).rejects.toThrow();
      expect((await postById(db, post.id)).status).toBe("scheduled");
    });

    it("throws for a missing post", async () => {
      await expect(runGenerateDrafts(makeDeps(db), { postId: 999_999 })).rejects.toThrow();
    });
  });
});

// 2026-12-14: three collected posts without any product sat at the head of the queue (oldest
// first), failed every day and kept the posts behind them from ever getting a draft.
describe("runGenerateDrafts: posts without products", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  async function insertEmptyCollectedPost(slug: string, createdAt: Date) {
    const [row] = await db
      .insert(schema.posts)
      .values({ type: "guide", slug, title: `빈 글 ${slug}`, bodyJson: {}, status: "products_collected", priceBasisDate: SEED_BASIS_DATE, createdAt })
      .returning({ id: schema.posts.id });
    return row!.id;
  }

  it("skips them so the posts behind them get their drafts, and never calls the LLM for them", async () => {
    const old = new Date(NOW.getTime() - 48 * 3_600_000);
    const empty = [await insertEmptyCollectedPost("empty-a", old), await insertEmptyCollectedPost("empty-b", old), await insertEmptyCollectedPost("empty-c", old)];
    const real = await insertCollectedPost(db, { slug: "collected-real", title: "제습기 고르는 법", categorySlug: "living" });
    const llm = fakeLlm();

    const detail = await runGenerateDrafts(makeDeps(db, { llm }));

    expect(detail).toEqual({ generated: 1, failed: 0 });
    expect(llm.calls).toHaveLength(1);
    expect((await postById(db, real)).status).toBe("in_review");
    for (const id of empty) expect((await postById(db, id)).status).toBe("products_collected");
  });
});
