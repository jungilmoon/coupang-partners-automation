import { PGlite } from "@electric-sql/pglite";
import { schema, type PostStatus } from "@repo/db";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { loadDraftInput, saveDraft } from "./db";
import type { GuideDraft } from "./draft-schema";
import { DraftValidationError } from "./generate-draft";
import * as contentIndex from "./index";
import { GuideDraftSchema } from "./draft-schema";
import {
  ALLOWED_TRANSITIONS,
  ApprovalBlockedError,
  ReviewError,
  AUTO_REVIEWER,
  approveDraft,
  autoApproveDrafts,
  changePostStatus,
  loadDraftForReview,
  nextPublishSlot,
  updateDraft,
} from "./review";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

// Seed price basis date is 2026-11-25. 2026-11-27T00:00Z is 09:00 KST, before the 10:00 KST slot.
const NOW = new Date("2026-11-27T00:00:00Z");
const SLOT_1127 = new Date("2026-11-27T01:00:00Z"); // 2026-11-27 10:00 KST
const SLOT_1128 = new Date("2026-11-28T01:00:00Z");
const SLOT_1129 = new Date("2026-11-29T01:00:00Z");

const DRAFT_SLUG = "wireless-earbuds-guide"; // status draft, passes every check
const IN_REVIEW_SLUG = "winter-camping-guide"; // status in_review, wrong price sentence
const PUBLISHED_SLUG = "air-fryer-guide";

async function postBySlug(db: TestDb, slug: string) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  if (!post) throw new Error(`no post ${slug}`);
  return post;
}

async function postById(db: TestDb, id: number) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, id));
  return post!;
}

async function setStatus(db: TestDb, id: number, status: PostStatus) {
  await db.update(schema.posts).set({ status }).where(eq(schema.posts.id, id));
}

async function setDailyLimit(db: TestDb, limit: number) {
  await db
    .insert(schema.settings)
    .values({ id: 1, dailyPublishLimit: limit })
    .onConflictDoUpdate({ target: schema.settings.id, set: { dailyPublishLimit: limit } });
}

let extraSlug = 0;
/** A bare post occupying a publish slot (for daily-limit counting). */
async function insertSlotPost(
  db: TestDb,
  values: { status: PostStatus; scheduledAt?: Date | null; publishedAt?: Date | null },
) {
  extraSlug += 1;
  const [row] = await db
    .insert(schema.posts)
    .values({
      type: "guide",
      slug: `slot-post-${extraSlug}`,
      title: `슬롯 글 ${extraSlug}`,
      bodyJson: {},
      status: values.status,
      scheduledAt: values.scheduledAt ?? null,
      publishedAt: values.publishedAt ?? null,
      priceBasisDate: "2026-11-25",
    })
    .returning({ id: schema.posts.id });
  return row!.id;
}

/** A second approvable draft (dehumidifier topic, living category), worded unlike any seed post. */
async function insertSecondPassingDraft(db: TestDb): Promise<number> {
  const input = await loadDraftInput(db, 4); // 제습기 고르는 법
  const draft: GuideDraft = {
    title: "장마철 습기 잡는 생활가전 정리",
    summary: "눅눅한 방과 빨래 냄새가 고민이라면 물통 비우기와 소음, 이동 편의를 먼저 따져 보세요.",
    criteria: [
      { name: "물통 관리", description: "물통을 자주 비워야 하는지, 연속 배수 호스를 쓸 수 있는지 봅니다." },
      { name: "이동 편의", description: "바퀴와 손잡이가 있으면 방마다 옮기기 편합니다." },
    ],
    products: input.products.map((p) => ({
      productId: p.productId,
      pros: [`${p.name}은 버튼 구성이 단순해서 부모님도 쉽게 다룹니다.`],
      cons: ["처음 개봉하면 플라스틱 냄새가 잠시 납니다."],
      bestFor: "빨래를 실내에서 말리는 자취생",
    })),
    comparison: { columns: ["이동 편의"], rows: input.products.map((p) => ({ productId: p.productId, cells: ["좋음"] })) },
    faq: [{ q: "겨울에도 쓸모가 있나요?", a: "결로가 생기는 북향 방이라면 겨울에도 도움이 됩니다." }],
  };
  const { postId } = await saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug: "dehumidifier-guide" });
  return postId;
}

/** Returns a copy of the draft with `sentence` appended to the pros of the first product. */
function withPro(draft: GuideDraft, sentence: string): GuideDraft {
  return { ...draft, products: draft.products.map((p, i) => (i === 0 ? { ...p, pros: [...p.pros, sentence] } : p)) };
}

describe("review", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db);
  });

  it("is exported from the package index", () => {
    expect(contentIndex.loadDraftForReview).toBe(loadDraftForReview);
    expect(contentIndex.updateDraft).toBe(updateDraft);
    expect(contentIndex.approveDraft).toBe(approveDraft);
    expect(contentIndex.changePostStatus).toBe(changePostStatus);
    expect(contentIndex.nextPublishSlot).toBe(nextPublishSlot);
    expect(contentIndex.ALLOWED_TRANSITIONS).toBe(ALLOWED_TRANSITIONS);
    expect(contentIndex.ReviewError).toBe(ReviewError);
    expect(contentIndex.ApprovalBlockedError).toBe(ApprovalBlockedError);
  });

  it("ApprovalBlockedError is a ReviewError and an Error", () => {
    const err = new ApprovalBlockedError([]);
    expect(err).toBeInstanceOf(ReviewError);
    expect(err).toBeInstanceOf(Error);
    expect(err.checks).toEqual([]);
  });

  describe("ALLOWED_TRANSITIONS", () => {
    it("matches the plan's status flow exactly", () => {
      expect(ALLOWED_TRANSITIONS).toEqual({
        topic_candidate: [],
        products_collected: [],
        draft: ["in_review", "unpublished"],
        in_review: ["draft", "unpublished"],
        scheduled: ["in_review", "unpublished"],
        published: ["needs_update", "unpublished"],
        needs_update: ["in_review", "unpublished"],
        unpublished: ["in_review"],
      });
    });

    it("never allows a manual move to scheduled or published", () => {
      for (const targets of Object.values(ALLOWED_TRANSITIONS)) {
        expect(targets).not.toContain("scheduled");
        expect(targets).not.toContain("published");
      }
    });
  });

  describe("loadDraftForReview", () => {
    it("returns null for an unknown post", async () => {
      expect(await loadDraftForReview(db, 9999, { now: NOW })).toBeNull();
    });

    it("lists each product's source and last check date (KST) so the reviewer can recheck manual prices", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const [first] = await db
        .select({ productId: schema.postProducts.productId })
        .from(schema.postProducts)
        .where(eq(schema.postProducts.postId, post.id))
        .orderBy(asc(schema.postProducts.rank));
      // 2026-11-29T16:00Z is 2026-11-30 01:00 KST.
      await db
        .update(schema.products)
        .set({ source: "manual", lastCheckedAt: new Date("2026-11-29T16:00:00Z") })
        .where(eq(schema.products.id, first!.productId));

      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.priceProducts.map((p) => p.productId)).toEqual(view.input.products.map((p) => p.productId));
      expect(view.priceProducts[0]).toMatchObject({ productId: first!.productId, source: "manual", lastCheckedDate: "2026-11-30" });
      expect(view.priceProducts.slice(1).every((p) => p.source === "api" && p.lastCheckedDate === "2026-11-25")).toBe(true);
      expect(view.priceProducts[0]).toHaveProperty("price");
      expect(view.priceProducts[0]).toHaveProperty("name");
      expect(view.priceProducts[0]).toHaveProperty("isAvailable");
    });

    it("loads the seed draft post with its DB facts, a valid draft, five checks and canApprove true", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;

      expect(view.post).toEqual({
        id: post.id,
        slug: DRAFT_SLUG,
        title: post.title,
        status: "draft",
        type: "guide",
        priceBasisDate: "2026-11-25",
        editorNotes: null,
        publishedAt: null,
        scheduledAt: null,
        reviewedBy: null,
        reviewedAt: null,
        llmModel: "seed",
        promptVersion: 1,
      });

      const rows = await db
        .select({ pp: schema.postProducts, p: schema.products })
        .from(schema.postProducts)
        .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
        .where(eq(schema.postProducts.postId, post.id))
        .orderBy(asc(schema.postProducts.rank));
      expect(view.input.products).toEqual(
        rows.map(({ pp, p }) => ({
          productId: p.id,
          name: p.name,
          price: p.price,
          isRocket: p.isRocket,
          triedByMe: p.triedByMe,
          linkId: pp.linkId,
          isAvailable: p.isAvailable,
        })),
      );
      const [topic] = await db.select().from(schema.topics).where(eq(schema.topics.id, post.topicId!));
      expect(view.input.topic).toEqual({
        id: topic!.id,
        title: topic!.title,
        keyword: topic!.keyword,
        categoryId: topic!.categoryId,
      });
      expect(view.input.priceBasisDate).toBe("2026-11-25");
      expect(view.input.notes).toBeUndefined();

      expect(view.draft).toEqual(post.bodyJson);
      expect(view.draftError).toBeNull();
      expect(view.checks.map((c) => c.id)).toEqual([
        "disclosure",
        "forbidden_words",
        "numbers",
        "similarity",
        "price_basis",
      ]);
      expect(view.checks.filter((c) => !c.passed)).toEqual([]);
      expect(view.canApprove).toBe(true);
    });

    it("locks approval for the seed in_review post because its wrong price fails the numbers check", async () => {
      const post = await postBySlug(db, IN_REVIEW_SLUG);
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.draft).not.toBeNull();
      expect(view.checks.find((c) => c.id === "numbers")!.passed).toBe(false);
      expect(view.canApprove).toBe(false);
    });

    it("does not compare a post with itself in the similarity check", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      const sim = view.checks.find((c) => c.id === "similarity")!;
      expect(sim.passed).toBe(true);
      expect(sim.issues.some((s) => s.includes(`#${post.id}`))).toBe(false);
    });

    it("orders input products by post_products rank", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const pps = await db
        .select()
        .from(schema.postProducts)
        .where(eq(schema.postProducts.postId, post.id))
        .orderBy(asc(schema.postProducts.rank));
      const reversed = [...pps].reverse();
      for (const [i, pp] of reversed.entries()) {
        await db
          .update(schema.postProducts)
          .set({ rank: i + 1 })
          .where(eq(schema.postProducts.productId, pp.productId));
      }
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.input.products.map((p) => p.productId)).toEqual(reversed.map((pp) => pp.productId));
    });

    it("cannot approve a post that is not draft or in_review even when every check passes", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      for (const status of ["published", "scheduled", "needs_update", "unpublished"] as const) {
        await setStatus(db, post.id, status);
        const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
        expect(view.checks.every((c) => c.passed)).toBe(true);
        expect(view.canApprove).toBe(false);
      }
    });

    it("can approve an in_review post whose checks all pass", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await setStatus(db, post.id, "in_review");
      expect((await loadDraftForReview(db, post.id, { now: NOW }))!.canApprove).toBe(true);
    });

    it("reports a malformed body_json as draftError with no checks and approval locked", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ bodyJson: { summary: "옛 형식" } }).where(eq(schema.posts.id, post.id));
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.draft).toBeNull();
      expect(typeof view.draftError).toBe("string");
      expect(view.draftError!.length).toBeGreaterThan(0);
      expect(view.checks).toEqual([]);
      expect(view.canApprove).toBe(false);
    });

    it("reports a body that references products not attached to the post as draftError", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const body = post.bodyJson as GuideDraft;
      const broken = { ...body, products: body.products.map((p, i) => (i === 0 ? { ...p, productId: 9999 } : p)) };
      await db.update(schema.posts).set({ bodyJson: broken }).where(eq(schema.posts.id, post.id));
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.draft).toBeNull();
      expect(view.draftError).toContain("9999");
      expect(view.canApprove).toBe(false);
    });

    it("fails the price basis check and locks approval when a product is sold out", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const view0 = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      const soldOut = view0.input.products[1]!;
      await db.update(schema.products).set({ isAvailable: false }).where(eq(schema.products.id, soldOut.productId));

      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.input.products[1]!.isAvailable).toBe(false);
      const pb = view.checks.find((c) => c.id === "price_basis")!;
      expect(pb.passed).toBe(false);
      expect(pb.issues.some((s) => s.includes(soldOut.name))).toBe(true);
      expect(view.canApprove).toBe(false);
    });

    it("fails the price basis check when the basis date is more than 7 days old (KST)", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      // 2026-12-02 is exactly 7 days after 2026-11-25; 2026-12-03 is 8.
      const ok = (await loadDraftForReview(db, post.id, { now: new Date("2026-12-02T00:00:00Z") }))!;
      expect(ok.canApprove).toBe(true);
      const stale = (await loadDraftForReview(db, post.id, { now: new Date("2026-12-03T00:00:00Z") }))!;
      expect(stale.checks.find((c) => c.id === "price_basis")!.passed).toBe(false);
      expect(stale.canApprove).toBe(false);
    });

    it("fails the price basis check when the post has no basis date", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ priceBasisDate: null }).where(eq(schema.posts.id, post.id));
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.post.priceBasisDate).toBeNull();
      expect(view.input.priceBasisDate).toBe("");
      expect(view.checks.find((c) => c.id === "price_basis")!.passed).toBe(false);
      expect(view.canApprove).toBe(false);
    });

    it("falls back to the post title and category when the post has no topic", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ topicId: null }).where(eq(schema.posts.id, post.id));
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.input.topic).toEqual({ id: null, title: post.title, keyword: "", categoryId: post.categoryId });
    });

    it("passes the editor notes to the checks as input.notes", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ editorNotes: "직접 써 보니 소음 50dB" }).where(eq(schema.posts.id, post.id));
      const view = (await loadDraftForReview(db, post.id, { now: NOW }))!;
      expect(view.post.editorNotes).toBe("직접 써 보니 소음 50dB");
      expect(view.input.notes).toBe("직접 써 보니 소음 50dB");
    });
  });

  describe("updateDraft", () => {
    it("saves the edited body, syncs the title, stores notes and keeps the status", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const draft = { ...(post.bodyJson as GuideDraft), title: "무선 이어폰, 귀 모양부터 확인하세요" };
      const view = await updateDraft(db, post.id, { draft, editorNotes: "출퇴근길에 두 달 사용" }, { now: NOW });

      expect(view.post).toMatchObject({ title: draft.title, editorNotes: "출퇴근길에 두 달 사용", status: "draft" });
      expect(view.draft).toEqual(draft);
      const row = await postById(db, post.id);
      expect(row.bodyJson).toEqual(draft);
      expect(row.title).toBe(draft.title);
      expect(row.editorNotes).toBe("출퇴근길에 두 달 사용");
      expect(row.status).toBe("draft");
    });

    it("recomputes the checks: an injected wrong price locks approval", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const draft = withPro(post.bodyJson as GuideDraft, "지금 1,234원에 살 수 있습니다.");
      const view = await updateDraft(db, post.id, { draft }, { now: NOW });
      const numbers = view.checks.find((c) => c.id === "numbers")!;
      expect(numbers.passed).toBe(false);
      expect(numbers.issues.some((s) => s.includes("1,234원"))).toBe(true);
      expect(view.canApprove).toBe(false);
    });

    it("allows a number that appears in the editor notes (소음 50dB)", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const draft = withPro(post.bodyJson as GuideDraft, "소음이 50dB 정도로 조용한 편입니다.");

      const without = await updateDraft(db, post.id, { draft, editorNotes: null }, { now: NOW });
      expect(without.checks.find((c) => c.id === "numbers")!.passed).toBe(false);

      const withNotes = await updateDraft(db, post.id, { draft, editorNotes: "소음 50dB" }, { now: NOW });
      expect(withNotes.checks.find((c) => c.id === "numbers")!.passed).toBe(true);
      expect(withNotes.input.notes).toBe("소음 50dB");
    });

    it("keeps in_review status when editing an in_review post", async () => {
      const post = await postBySlug(db, IN_REVIEW_SLUG);
      const view = await updateDraft(db, post.id, { draft: post.bodyJson }, { now: NOW });
      expect(view.post.status).toBe("in_review");
      expect((await postById(db, post.id)).status).toBe("in_review");
    });

    it("allows editing a needs_update post", async () => {
      const post = await postBySlug(db, PUBLISHED_SLUG);
      await setStatus(db, post.id, "needs_update");
      const draft = { ...(post.bodyJson as GuideDraft), title: "에어프라이어 고르는 법 (가격 갱신)" };
      const view = await updateDraft(db, post.id, { draft }, { now: NOW });
      expect(view.post).toMatchObject({ status: "needs_update", title: draft.title });
    });

    it("rejects editing a published or scheduled post with ReviewError and writes nothing", async () => {
      const published = await postBySlug(db, PUBLISHED_SLUG);
      const draft = { ...(published.bodyJson as GuideDraft), title: "바뀐 제목" };
      await expect(updateDraft(db, published.id, { draft }, { now: NOW })).rejects.toBeInstanceOf(ReviewError);
      expect((await postById(db, published.id)).title).toBe(published.title);

      const other = await postBySlug(db, DRAFT_SLUG);
      await setStatus(db, other.id, "scheduled");
      await expect(
        updateDraft(db, other.id, { draft: { ...(other.bodyJson as GuideDraft), title: "x" } }, { now: NOW }),
      ).rejects.toBeInstanceOf(ReviewError);
    });

    it("rejects a malformed draft with DraftValidationError and writes nothing", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await expect(
        updateDraft(db, post.id, { draft: { title: "제목만" }, editorNotes: "메모" }, { now: NOW }),
      ).rejects.toBeInstanceOf(DraftValidationError);
      const row = await postById(db, post.id);
      expect(row.bodyJson).toEqual(post.bodyJson);
      expect(row.editorNotes).toBeNull();
    });

    it("rejects a draft with a price field (strict schema)", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const body = post.bodyJson as GuideDraft;
      const withPrice = { ...body, products: body.products.map((p) => ({ ...p, price: 1000 })) };
      await expect(updateDraft(db, post.id, { draft: withPrice }, { now: NOW })).rejects.toBeInstanceOf(
        DraftValidationError,
      );
    });

    it("rejects a draft that references a product not attached to the post", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const body = post.bodyJson as GuideDraft;
      const swapped = { ...body, products: body.products.map((p, i) => (i === 0 ? { ...p, productId: 1 } : p)) };
      await expect(updateDraft(db, post.id, { draft: swapped }, { now: NOW })).rejects.toBeInstanceOf(
        DraftValidationError,
      );
      expect((await postById(db, post.id)).bodyJson).toEqual(post.bodyJson);
    });

    it("throws for an unknown post", async () => {
      await expect(updateDraft(db, 9999, { draft: {} }, { now: NOW })).rejects.toThrow();
    });
  });

  describe("nextPublishSlot", () => {
    it("uses today's 10:00 KST when now is before it", async () => {
      expect(await nextPublishSlot(db, { now: NOW, limit: 3 })).toEqual(SLOT_1127);
    });

    it("uses tomorrow when now is at or after today's 10:00 KST", async () => {
      expect(await nextPublishSlot(db, { now: new Date("2026-11-27T02:00:00Z"), limit: 3 })).toEqual(SLOT_1128);
      expect(await nextPublishSlot(db, { now: SLOT_1127, limit: 3 })).toEqual(SLOT_1128);
    });

    it("uses the KST date: 2026-11-26T16:00Z is already 2026-11-27 01:00 KST", async () => {
      expect(await nextPublishSlot(db, { now: new Date("2026-11-26T16:00:00Z"), limit: 3 })).toEqual(SLOT_1127);
    });

    it("skips a day that already has `limit` scheduled posts", async () => {
      for (let i = 0; i < 3; i++) await insertSlotPost(db, { status: "scheduled", scheduledAt: SLOT_1127 });
      expect(await nextPublishSlot(db, { now: NOW, limit: 3 })).toEqual(SLOT_1128);
      expect(await nextPublishSlot(db, { now: NOW, limit: 4 })).toEqual(SLOT_1127);
    });

    it("counts published posts by published_at and skips several full days", async () => {
      await insertSlotPost(db, { status: "published", publishedAt: new Date("2026-11-27T05:00:00Z") });
      await insertSlotPost(db, { status: "scheduled", scheduledAt: SLOT_1128 });
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1129);
    });

    it("a post published before uses no slot when it is scheduled again, and is approved into a full day", async () => {
      await setDailyLimit(db, 1);
      const before = new Date("2026-11-10T01:00:00Z");
      await insertSlotPost(db, { status: "scheduled", scheduledAt: SLOT_1127, publishedAt: before });
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1127);

      await insertSlotPost(db, { status: "scheduled", scheduledAt: SLOT_1127 });
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1128);
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ publishedAt: before }).where(eq(schema.posts.id, post.id));
      expect(await approveDraft(db, post.id, { reviewer: "editor@example.com", now: NOW })).toEqual({ scheduledAt: SLOT_1127 });
    });

    it("groups by KST day: 2026-11-26T15:30Z counts for 2026-11-27", async () => {
      await insertSlotPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-26T15:30:00Z") });
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1128);
    });

    it("does not count a post scheduled for 2026-11-27T15:30Z (2026-11-28 KST) against 2026-11-27", async () => {
      await insertSlotPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-27T15:30:00Z") });
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1127);
    });

    it("ignores posts in other statuses even if they carry a scheduled_at", async () => {
      for (const status of ["draft", "in_review", "unpublished", "needs_update"] as const) {
        await insertSlotPost(db, { status, scheduledAt: SLOT_1127 });
      }
      expect(await nextPublishSlot(db, { now: NOW, limit: 1 })).toEqual(SLOT_1127);
    });
  });

  describe("autoApproveDrafts (step 12d: the review-queue switch)", () => {
    it("approves first-time drafts that pass every check, through approveDraft, and leaves the rest to a person", async () => {
      const ok = await postBySlug(db, DRAFT_SLUG);
      const blocked = await postBySlug(db, IN_REVIEW_SLUG);
      const result = await autoApproveDrafts(db, { now: NOW });
      expect(result.approved).toEqual([{ postId: ok.id, title: ok.title, scheduledAt: SLOT_1127 }]);
      expect(result.skipped.map((s) => s.postId)).toContain(blocked.id);
      expect(await postById(db, ok.id)).toMatchObject({ status: "scheduled", reviewedBy: AUTO_REVIEWER, reviewedAt: NOW });
      expect((await postById(db, blocked.id)).status).toBe("in_review");
    });

    it("replaces a forbidden word that has a safe substitute, then approves; a false claim stays in the queue", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const body = GuideDraftSchema.parse(post.bodyJson);
      const withQuestion = (q: string) => ({ ...body, faq: [{ q, a: "상세 페이지를 확인하세요." }] });
      await db.update(schema.posts).set({ bodyJson: withQuestion("최저가 보장 상품인가요?") }).where(eq(schema.posts.id, post.id));
      expect((await autoApproveDrafts(db, { now: NOW })).approved).toEqual([]);

      await db.update(schema.posts).set({ bodyJson: withQuestion("비싸면 무조건 좋은가요?") }).where(eq(schema.posts.id, post.id));
      const { approved } = await autoApproveDrafts(db, { now: NOW });
      expect(approved).toEqual([expect.objectContaining({ postId: post.id, replaced: [{ from: "무조건", to: "항상", sentence: "비싸면 항상 좋은가요?" }] })]);
      const saved = await postById(db, post.id);
      expect(saved.status).toBe("scheduled");
      expect(GuideDraftSchema.parse(saved.bodyJson).faq[0]!.q).toBe("비싸면 항상 좋은가요?");
    });

    it("never auto-approves a post a person approved before (e.g. back from needs_update) or one without an English slug", async () => {
      const again = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ status: "in_review", reviewedBy: "editor@example.com", reviewedAt: new Date("2026-11-20T00:00:00Z") }).where(eq(schema.posts.id, again.id));
      let result = await autoApproveDrafts(db, { now: NOW });
      expect(result.approved).toEqual([]);
      expect(result.skipped.find((s) => s.postId === again.id)?.reason).toMatch(/사람/);

      await db.update(schema.posts).set({ reviewedBy: null, reviewedAt: null, slug: "draft-123" }).where(eq(schema.posts.id, again.id));
      result = await autoApproveDrafts(db, { now: NOW });
      expect(result.approved).toEqual([]);
      expect(result.skipped.find((s) => s.postId === again.id)?.reason).toMatch(/slug|주소/);
    });


    it("a person taking a draft off the queue (unpublish) is a human fail next to the checks (step 15)", async () => {
      const ok = await postBySlug(db, DRAFT_SLUG);
      await changePostStatus(db, ok.id, "in_review", { now: NOW });
      expect(await db.select().from(schema.automationDecisions)).toEqual([]);
      await changePostStatus(db, ok.id, "unpublished", { now: NOW });
      expect(await db.select().from(schema.automationDecisions)).toEqual([
        expect.objectContaining({ kind: "draft", targetId: ok.id, autoVerdict: "pass", humanVerdict: "fail" }),
      ]);
    });

    it("does not record an automatic approval as a human decision", async () => {
      await autoApproveDrafts(db, { now: NOW });
      expect(await db.select().from(schema.automationDecisions)).toEqual([]);
    });
  });

  describe("approveDraft", () => {
    // 5단계 완료 기준: 초안을 승인하면 상태가 `예약`으로 바뀐다. 점검 실패 글은 승인되지 않는다.
    it("ACCEPTANCE: the seed draft is scheduled at the next 10:00 KST slot; the seed in_review post with a wrong price is blocked", async () => {
      const draftPost = await postBySlug(db, DRAFT_SLUG);
      const result = await approveDraft(db, draftPost.id, { reviewer: "editor@example.com", now: NOW });
      expect(result).toEqual({ scheduledAt: SLOT_1127 });
      const approved = await postById(db, draftPost.id);
      expect(approved).toMatchObject({
        status: "scheduled",
        scheduledAt: SLOT_1127,
        reviewedBy: "editor@example.com",
        reviewedAt: NOW,
        publishedAt: null,
      });

      const reviewPost = await postBySlug(db, IN_REVIEW_SLUG);
      const err = await approveDraft(db, reviewPost.id, { reviewer: "editor@example.com", now: NOW }).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalBlockedError);
      expect(err).toBeInstanceOf(ReviewError);
      const numbers = (err as ApprovalBlockedError).checks.find((c) => c.id === "numbers");
      expect(numbers).toBeDefined();
      expect(numbers!.passed).toBe(false);
      const blocked = await postById(db, reviewPost.id);
      expect(blocked).toMatchObject({ status: "in_review", scheduledAt: null, reviewedBy: null, reviewedAt: null });
    });

    it("only reports failing checks in ApprovalBlockedError", async () => {
      const reviewPost = await postBySlug(db, IN_REVIEW_SLUG);
      const err = (await approveDraft(db, reviewPost.id, { reviewer: "e", now: NOW }).catch(
        (e: unknown) => e,
      )) as ApprovalBlockedError;
      expect(err.checks.length).toBeGreaterThan(0);
      expect(err.checks.every((c) => !c.passed)).toBe(true);
    });

    it("approves an in_review post whose checks pass", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await setStatus(db, post.id, "in_review");
      await approveDraft(db, post.id, { reviewer: "e", now: NOW });
      expect((await postById(db, post.id)).status).toBe("scheduled");
    });

    it("rejects a published or already scheduled post with ReviewError (not an approval block)", async () => {
      const published = await postBySlug(db, PUBLISHED_SLUG);
      const err1 = await approveDraft(db, published.id, { reviewer: "e", now: NOW }).catch((e: unknown) => e);
      expect(err1).toBeInstanceOf(ReviewError);
      expect(err1).not.toBeInstanceOf(ApprovalBlockedError);
      expect(await postById(db, published.id)).toMatchObject({ status: "published", reviewedBy: null });

      const draftPost = await postBySlug(db, DRAFT_SLUG);
      await approveDraft(db, draftPost.id, { reviewer: "e", now: NOW });
      const err2 = await approveDraft(db, draftPost.id, { reviewer: "e", now: NOW }).catch((e: unknown) => e);
      expect(err2).toBeInstanceOf(ReviewError);
      expect(err2).not.toBeInstanceOf(ApprovalBlockedError);
      expect((await postById(db, draftPost.id)).scheduledAt).toEqual(SLOT_1127);
    });

    it("rejects needs_update and unpublished posts (they go back to in_review first)", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      for (const status of ["needs_update", "unpublished"] as const) {
        await setStatus(db, post.id, status);
        await expect(approveDraft(db, post.id, { reviewer: "e", now: NOW })).rejects.toBeInstanceOf(ReviewError);
        expect((await postById(db, post.id)).status).toBe(status);
      }
    });

    it("blocks a post with a malformed body", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ bodyJson: { summary: "옛 형식" } }).where(eq(schema.posts.id, post.id));
      await expect(approveDraft(db, post.id, { reviewer: "e", now: NOW })).rejects.toBeInstanceOf(ReviewError);
      expect((await postById(db, post.id)).status).toBe("draft");
    });

    it("blocks a post with a stale price basis date", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const err = await approveDraft(db, post.id, { reviewer: "e", now: new Date("2026-12-03T00:00:00Z") }).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ApprovalBlockedError);
      expect((err as ApprovalBlockedError).checks.map((c) => c.id)).toContain("price_basis");
      expect((await postById(db, post.id)).status).toBe("draft");
    });

    it("throws for an unknown post", async () => {
      await expect(approveDraft(db, 9999, { reviewer: "e", now: NOW })).rejects.toThrow();
    });

    it("uses the default daily limit of 3 when no settings were changed", async () => {
      for (let i = 0; i < 3; i++) await insertSlotPost(db, { status: "scheduled", scheduledAt: SLOT_1127 });
      const post = await postBySlug(db, DRAFT_SLUG);
      expect(await approveDraft(db, post.id, { reviewer: "e", now: NOW })).toEqual({ scheduledAt: SLOT_1128 });
    });

    it("respects the daily publish limit from settings: limit 1 puts two approvals on different days", async () => {
      await setDailyLimit(db, 1);
      const first = await postBySlug(db, DRAFT_SLUG);
      const secondId = await insertSecondPassingDraft(db);
      expect((await loadDraftForReview(db, secondId, { now: NOW }))!.canApprove).toBe(true);

      const a = await approveDraft(db, first.id, { reviewer: "e", now: NOW });
      const b = await approveDraft(db, secondId, { reviewer: "e", now: NOW });
      expect(a.scheduledAt).toEqual(SLOT_1127);
      expect(b.scheduledAt).toEqual(SLOT_1128);
    });

    it("never exceeds the daily limit even when two approvals run at the same time", async () => {
      await setDailyLimit(db, 1);
      const first = await postBySlug(db, DRAFT_SLUG);
      const secondId = await insertSecondPassingDraft(db);
      const [a, b] = await Promise.all([
        approveDraft(db, first.id, { reviewer: "e", now: NOW }),
        approveDraft(db, secondId, { reviewer: "e", now: NOW }),
      ]);
      expect([a.scheduledAt.getTime(), b.scheduledAt.getTime()].sort()).toEqual([
        SLOT_1127.getTime(),
        SLOT_1128.getTime(),
      ]);
    });
  });

  describe("changePostStatus", () => {
    it("moves along allowed transitions", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await changePostStatus(db, post.id, "in_review", { now: NOW });
      expect((await postById(db, post.id)).status).toBe("in_review");
      await changePostStatus(db, post.id, "draft", { now: NOW });
      expect((await postById(db, post.id)).status).toBe("draft");

      const published = await postBySlug(db, PUBLISHED_SLUG);
      await changePostStatus(db, published.id, "needs_update", { now: NOW });
      await changePostStatus(db, published.id, "in_review", { now: NOW });
      expect((await postById(db, published.id)).status).toBe("in_review");

      await changePostStatus(db, published.id, "unpublished", { now: NOW });
      await changePostStatus(db, published.id, "in_review", { now: NOW });
      expect((await postById(db, published.id)).status).toBe("in_review");
    });

    const forbidden: [PostStatus, PostStatus][] = [
      ["draft", "published"],
      ["draft", "scheduled"],
      ["in_review", "scheduled"],
      ["in_review", "published"],
      ["published", "draft"],
      ["unpublished", "published"],
      ["topic_candidate", "draft"],
      ["products_collected", "in_review"],
    ];
    for (const [from, to] of forbidden) {
      it(`rejects ${from} -> ${to} with ReviewError and leaves the status unchanged`, async () => {
        const post = await postBySlug(db, DRAFT_SLUG);
        await setStatus(db, post.id, from);
        await expect(changePostStatus(db, post.id, to, { now: NOW })).rejects.toBeInstanceOf(ReviewError);
        expect((await postById(db, post.id)).status).toBe(from);
      });
    }

    it("clears scheduled_at when a scheduled post goes back to review", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await approveDraft(db, post.id, { reviewer: "e", now: NOW });
      await changePostStatus(db, post.id, "in_review", { now: NOW });
      expect(await postById(db, post.id)).toMatchObject({ status: "in_review", scheduledAt: null });
    });

    it("clears scheduled_at when a scheduled post is unpublished", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await approveDraft(db, post.id, { reviewer: "e", now: NOW });
      await changePostStatus(db, post.id, "unpublished", { now: NOW });
      expect(await postById(db, post.id)).toMatchObject({ status: "unpublished", scheduledAt: null });
    });

    it("throws for an unknown post", async () => {
      await expect(changePostStatus(db, 9999, "in_review", { now: NOW })).rejects.toThrow();
    });
  });
});
