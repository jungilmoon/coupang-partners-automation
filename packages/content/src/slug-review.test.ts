// Slug rules enforced by the existing write paths (saveDraft, updateDraft, approveDraft).
// Kept separate from slug.test.ts so these fail on behaviour, not on a missing module.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { loadDraftInput, saveDraft } from "./db";
import type { GuideDraft } from "./draft-schema";
import { ApprovalBlockedError, ReviewError, approveDraft, updateDraft } from "./review";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-11-27T00:00:00Z"); // 09:00 KST, seed price basis 2026-11-25
const DRAFT_SLUG = "wireless-earbuds-guide"; // draft, passes every check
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

// updateDraft gains an optional slug; cast keeps this file compiling against the step-5 signature.
type UpdateArgs = { draft: unknown; editorNotes?: string | null; slug?: string };
const updateDraftWithSlug = updateDraft as unknown as (
  db: TestDb,
  postId: number,
  args: UpdateArgs,
  opts?: { now?: Date },
) => ReturnType<typeof updateDraft>;

describe("slug rules on write paths", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db);
  });

  describe("saveDraft", () => {
    async function draftForTopic(topicId: number) {
      const input = await loadDraftInput(db, topicId);
      const draft: GuideDraft = {
        title: "제습기 정리",
        summary: "장마철 습기 고민을 덜어 주는 생활가전을 쓰임새별로 정리했습니다.",
        criteria: [{ name: "물통 관리", description: "물통을 자주 비워야 하는지 확인합니다." }],
        products: input.products.map((p) => ({
          productId: p.productId,
          pros: ["버튼 구성이 단순합니다."],
          cons: ["처음에는 냄새가 잠시 납니다."],
          bestFor: "실내에서 빨래를 말리는 분",
        })),
        comparison: { columns: ["이동"], rows: input.products.map((p) => ({ productId: p.productId, cells: ["좋음"] })) },
        faq: [{ q: "겨울에도 쓰나요?", a: "결로가 생기는 방이라면 도움이 됩니다." }],
      };
      return { input, draft };
    }

    it("throws for a Korean slug and inserts nothing", async () => {
      const { input, draft } = await draftForTopic(4);
      const before = await db.select().from(schema.posts);
      await expect(
        saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug: "무선-이어폰-draft-1" }),
      ).rejects.toThrow();
      const after = await db.select().from(schema.posts);
      expect(after).toHaveLength(before.length);
    });

    it.each(["Dehumidifier-Guide", "dehumidifier guide", "dehumidifier--guide", "-dehumidifier"])(
      "throws for invalid slug %j",
      async (slug) => {
        const { input, draft } = await draftForTopic(4);
        await expect(saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug })).rejects.toThrow();
      },
    );

    it("still saves a valid slug", async () => {
      const { input, draft } = await draftForTopic(4);
      const { postId } = await saveDraft(db, { draft, input, model: "fake-model", promptVersion: 1, slug: "dehumidifier-guide" });
      expect((await postById(db, postId)).slug).toBe("dehumidifier-guide");
    });
  });

  describe("updateDraft", () => {
    it("saves a valid new slug", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await updateDraftWithSlug(db, post.id, { draft: post.bodyJson, slug: "wireless-earbuds-2026" }, { now: NOW });
      expect((await postById(db, post.id)).slug).toBe("wireless-earbuds-2026");
    });

    // 2026-12-28: links to a published address are already shared.
    it("locks the slug of a post that was published before, but still saves the rest", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ status: "in_review", publishedAt: new Date("2026-11-20T01:00:00Z") }).where(eq(schema.posts.id, post.id));
      const draft = { ...(post.bodyJson as GuideDraft), summary: "바뀐 요약입니다." };
      const err = await updateDraftWithSlug(db, post.id, { draft, slug: "wireless-earbuds-2026" }, { now: NOW }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ReviewError);
      expect(await postById(db, post.id)).toMatchObject({ slug: DRAFT_SLUG, bodyJson: post.bodyJson });

      const view = await updateDraft(db, post.id, { draft, slug: DRAFT_SLUG }, { now: NOW });
      expect(view.post.publishedAt).not.toBeNull();
      expect((await postById(db, post.id)).bodyJson).toMatchObject({ summary: "바뀐 요약입니다." });
    });

    it("keeps the slug when slug is omitted", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await updateDraftWithSlug(db, post.id, { draft: post.bodyJson }, { now: NOW });
      expect((await postById(db, post.id)).slug).toBe(DRAFT_SLUG);
    });

    it.each(["무선-이어폰", "Wireless-Earbuds", "wireless earbuds", "wireless--earbuds", "ab"])(
      "rejects invalid slug %j with ReviewError and writes nothing",
      async (slug) => {
        const post = await postBySlug(db, DRAFT_SLUG);
        const changed = { ...(post.bodyJson as GuideDraft), title: "바뀐 제목이 저장되면 안 됩니다" };
        await expect(
          updateDraftWithSlug(db, post.id, { draft: changed, slug, editorNotes: "메모" }, { now: NOW }),
        ).rejects.toBeInstanceOf(ReviewError);
        const after = await postById(db, post.id);
        expect(after.slug).toBe(DRAFT_SLUG);
        expect(after.title).toBe(post.title);
        expect(after.bodyJson).toEqual(post.bodyJson);
        expect(after.editorNotes).toBeNull();
      },
    );

    it("rejects a slug already used by another post with ReviewError and writes nothing", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      const changed = { ...(post.bodyJson as GuideDraft), title: "바뀐 제목이 저장되면 안 됩니다" };
      await expect(
        updateDraftWithSlug(db, post.id, { draft: changed, slug: PUBLISHED_SLUG, editorNotes: "메모" }, { now: NOW }),
      ).rejects.toBeInstanceOf(ReviewError);
      const after = await postById(db, post.id);
      expect(after.slug).toBe(DRAFT_SLUG);
      expect(after.title).toBe(post.title);
      expect(after.editorNotes).toBeNull();
    });

    it("accepts the post's own current slug", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await updateDraftWithSlug(db, post.id, { draft: post.bodyJson, slug: DRAFT_SLUG }, { now: NOW });
      expect((await postById(db, post.id)).slug).toBe(DRAFT_SLUG);
    });
  });

  describe("approveDraft", () => {
    it("rejects a post whose slug is invalid with ReviewError (not ApprovalBlockedError) and keeps its status", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ slug: "무선-이어폰" }).where(eq(schema.posts.id, post.id));

      const err = await approveDraft(db, post.id, { reviewer: "operator@example.com", now: NOW }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ReviewError);
      expect(err).not.toBeInstanceOf(ApprovalBlockedError);

      const after = await postById(db, post.id);
      expect(after.status).toBe("draft");
      expect(after.scheduledAt).toBeNull();
      expect(after.reviewedBy).toBeNull();
    });

    it("rejects an automatic draft- slug so a real English address is chosen before publishing", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await db.update(schema.posts).set({ slug: "draft-20261127121734200-t4" }).where(eq(schema.posts.id, post.id));

      const err = await approveDraft(db, post.id, { reviewer: "operator@example.com", now: NOW }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ReviewError);
      expect(err).not.toBeInstanceOf(ApprovalBlockedError);
      expect((await postById(db, post.id)).status).toBe("draft");
    });

    it("still approves the seed draft with its valid slug", async () => {
      const post = await postBySlug(db, DRAFT_SLUG);
      await approveDraft(db, post.id, { reviewer: "operator@example.com", now: NOW });
      expect((await postById(db, post.id)).status).toBe("scheduled");
    });
  });
});
