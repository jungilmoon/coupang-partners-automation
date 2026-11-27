// Seed posts must be real GuideDraft bodies so the step-5 editor and checks can open them.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { runChecks } from "./checks";
import { loadExistingPostTexts } from "./db";
import { validateDraft } from "./generate-draft";
import type { DraftInput } from "./types";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

// Seed price basis date is 2026-11-25; 2026-11-27T00:00Z is 09:00 KST two days later.
const NOW = new Date("2026-11-27T00:00:00Z");

/** DraftInput built straight from the DB rows of a post (independent of review.ts). */
async function inputForPost(db: TestDb, slug: string): Promise<{ postId: number; body: unknown; input: DraftInput }> {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  if (!post) throw new Error(`no seed post ${slug}`);
  const rows = await db
    .select({ pp: schema.postProducts, p: schema.products })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, post.id))
    .orderBy(asc(schema.postProducts.rank));
  const [topic] = post.topicId
    ? await db.select().from(schema.topics).where(eq(schema.topics.id, post.topicId))
    : [];
  return {
    postId: post.id,
    body: post.bodyJson,
    input: {
      topic: topic
        ? { id: topic.id, title: topic.title, keyword: topic.keyword, categoryId: topic.categoryId }
        : { id: null, title: post.title, keyword: "", categoryId: post.categoryId },
      products: rows.map(({ pp, p }) => ({
        productId: p.id,
        name: p.name,
        price: p.price,
        isRocket: p.isRocket,
        triedByMe: p.triedByMe,
        linkId: pp.linkId,
        isAvailable: p.isAvailable,
      })),
      priceBasisDate: post.priceBasisDate ?? "",
      notes: post.editorNotes ?? undefined,
    },
  };
}

describe("seed posts", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);
  });

  for (const slug of ["air-fryer-guide", "winter-camping-guide", "wireless-earbuds-guide"]) {
    it(`${slug}: body_json is a valid GuideDraft whose products match its post_products`, async () => {
      const { body, input } = await inputForPost(db, slug);
      const draft = validateDraft(body, input);
      expect(draft.products.map((p) => p.productId).sort((a, b) => a - b)).toEqual(
        input.products.map((p) => p.productId).sort((a, b) => a - b),
      );
    });

    it(`${slug}: title column equals the draft title`, async () => {
      const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
      expect((post!.bodyJson as { title: string }).title).toBe(post!.title);
    });
  }

  it("the draft post (wireless-earbuds-guide) passes every automatic check", async () => {
    const { postId, body, input } = await inputForPost(db, "wireless-earbuds-guide");
    const draft = validateDraft(body, input);
    const existingPosts = await loadExistingPostTexts(db, { excludePostId: postId });
    const results = runChecks({ draft, input, existingPosts, now: NOW });
    expect(results.filter((r) => !r.passed)).toEqual([]);
  });

  it("the in_review post (winter-camping-guide) contains a wrong price, so only the numbers check fails", async () => {
    const { postId, body, input } = await inputForPost(db, "winter-camping-guide");
    const draft = validateDraft(body, input);
    const existingPosts = await loadExistingPostTexts(db, { excludePostId: postId });
    const results = runChecks({ draft, input, existingPosts, now: NOW });
    expect(results.filter((r) => !r.passed).map((r) => r.id)).toEqual(["numbers"]);
    const numbers = results.find((r) => r.id === "numbers")!;
    expect(numbers.issues.some((s) => s.includes("원"))).toBe(true);
  });
});
