import { PGlite } from "@electric-sql/pglite";
import { count, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "./schema";
import { POST_STATUSES, POST_STATUS_LABELS } from "./labels";
import { seed, SEED_COUNTS } from "./seed";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

async function createTestDb() {
  const client = new PGlite();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const EXPECTED_TABLES = [
  "admins",
  "api_cache",
  "api_usage",
  "categories",
  "clicks",
  "deals",
  "jobs",
  "links",
  "post_products",
  "posts",
  "product_prices",
  "products",
  "prompts",
  "report_daily",
  "settings",
  "topics",
];

async function tableCount(db: TestDb, table: PgTable) {
  const [row] = await db.select({ n: count() }).from(table);
  return row?.n ?? 0;
}

describe("migrations", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  });

  it("create the 14 tables of the plan's data model (incl. deals) plus api_cache and settings", async () => {
    const rows = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
    );
    expect(rows.rows.map((r) => r.table_name)).toEqual(EXPECTED_TABLES);
  });

  it("define the post status enum in workflow order", async () => {
    const rows = await db.execute<{ v: string }>(
      sql`select unnest(enum_range(null::post_status))::text as v`,
    );
    expect(rows.rows.map((r) => r.v)).toEqual([
      "topic_candidate",
      "products_collected",
      "draft",
      "in_review",
      "scheduled",
      "published",
      "needs_update",
      "unpublished",
    ]);
    expect(rows.rows.map((r) => r.v)).toEqual([...POST_STATUSES]);
  });

  it("have a Korean label for every post status", () => {
    for (const status of POST_STATUSES) {
      expect(POST_STATUS_LABELS[status]).toBeTruthy();
    }
    expect(POST_STATUS_LABELS.in_review).toBe("검수 대기");
    expect(POST_STATUS_LABELS.unpublished).toBe("비공개");
  });
});

describe("seed", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);
  });

  it("inserts 5 categories, 30 products and 3 posts", async () => {
    expect(SEED_COUNTS).toMatchObject({ categories: 5, products: 30, posts: 3 });
    expect(await tableCount(db, schema.categories)).toBe(5);
    expect(await tableCount(db, schema.products)).toBe(30);
    expect(await tableCount(db, schema.posts)).toBe(3);
  });

  it("gives every product a price history row and a deeplink", async () => {
    const withoutPrice = await db.execute(
      sql`select p.id from products p left join product_prices pp on pp.product_id = p.id where pp.product_id is null`,
    );
    const withoutLink = await db.execute(
      sql`select p.id from products p left join links l on l.product_id = p.id where l.product_id is null`,
    );
    expect(withoutPrice.rows).toHaveLength(0);
    expect(withoutLink.rows).toHaveLength(0);
  });

  it("uses mock product ids and no invented image URLs", async () => {
    const rows = await db.select().from(schema.products);
    for (const p of rows) {
      expect(p.coupangProductId.startsWith("mock-")).toBe(true);
      expect(p.imageUrl).toBeNull();
    }
  });

  it("uses obviously fake deeplinks, never a real coupang.com URL", async () => {
    const rows = await db.select().from(schema.links);
    for (const l of rows) {
      expect(new URL(l.deeplinkUrl).hostname.endsWith(".invalid")).toBe(true);
      expect(l.deeplinkUrl).not.toContain("coupang.com");
    }
  });

  it("covers draft, in_review and published posts with a price basis date", async () => {
    const rows = await db.select().from(schema.posts);
    expect(rows.map((p) => p.status).sort()).toEqual(["draft", "in_review", "published"]);
    for (const p of rows) {
      expect(p.priceBasisDate).not.toBeNull();
    }
  });

  it("is idempotent", async () => {
    await seed(db);
    expect(await tableCount(db, schema.categories)).toBe(5);
    expect(await tableCount(db, schema.products)).toBe(30);
    expect(await tableCount(db, schema.posts)).toBe(3);
    expect(await tableCount(db, schema.productPrices)).toBe(SEED_COUNTS.products);
    expect(await tableCount(db, schema.settings)).toBe(1);
  });

  it("inserts the single default settings row (id 1: 3 posts/day, 20 Coupang calls/hour, 30,000 KRW LLM budget)", async () => {
    const rows = await db.select().from(schema.settings);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 1,
      dailyPublishLimit: 3,
      coupangHourlyLimit: 20,
      llmMonthlyBudgetKrw: 30000,
    });
  });

  it("does not delete admins (re-seeding must not lock the operator out)", async () => {
    await db.insert(schema.admins).values({ email: "operator@example.com", role: "operator", mfaEnabled: true });
    await seed(db);
    const rows = await db.select().from(schema.admins);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "operator@example.com", role: "operator", mfaEnabled: true });
  });

  it("gives every seed post a guide-shaped body_json with title and one entry per post product", async () => {
    // Full validation with validateDraft/runChecks lives in packages/content/src/seed-data.test.ts.
    const posts = await db.select().from(schema.posts);
    for (const p of posts) {
      const body = p.bodyJson as { title?: unknown; products?: { productId: number }[] };
      expect(typeof body.title).toBe("string");
      const pp = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, p.id));
      expect(Array.isArray(body.products)).toBe(true);
      expect(body.products!.map((x) => x.productId).sort((a, b) => a - b)).toEqual(
        pp.map((x) => x.productId).sort((a, b) => a - b),
      );
    }
  });
});

describe("settings table", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  });

  it("allows only the row with id 1", async () => {
    await expect(db.insert(schema.settings).values({ id: 2 })).rejects.toThrow();
  });

  it("rejects out-of-range limits at the database level", async () => {
    await expect(db.insert(schema.settings).values({ id: 1, coupangHourlyLimit: 31 })).rejects.toThrow();
    await expect(db.insert(schema.settings).values({ id: 1, dailyPublishLimit: 0 })).rejects.toThrow();
    await expect(db.insert(schema.settings).values({ id: 1, dailyPublishLimit: 11 })).rejects.toThrow();
    await expect(db.insert(schema.settings).values({ id: 1, llmMonthlyBudgetKrw: -1 })).rejects.toThrow();
  });
});

describe("constraints", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);
  });

  it("rejects a duplicate post slug", async () => {
    const [existing] = await db.select().from(schema.posts).limit(1);
    await expect(
      db.insert(schema.posts).values({
        type: "guide",
        slug: existing!.slug,
        title: "중복",
        bodyJson: {},
        status: "draft",
      }),
    ).rejects.toThrow();
  });

  it("allows only one active prompt per post type", async () => {
    await db.update(schema.prompts).set({ isActive: false }).where(eq(schema.prompts.postType, "review"));
    await db.insert(schema.prompts).values({ postType: "review", version: 101, body: "a", isActive: true });
    await expect(
      db.insert(schema.prompts).values({ postType: "review", version: 102, body: "b", isActive: true }),
    ).rejects.toThrow();
  });

  it("rejects a duplicate prompt version for the same post type", async () => {
    await db.insert(schema.prompts).values({ postType: "deal", version: 201, body: "a", isActive: false });
    await expect(
      db.insert(schema.prompts).values({ postType: "deal", version: 201, body: "b", isActive: false }),
    ).rejects.toThrow();
  });

  it("stores clicks without personal data columns", async () => {
    const rows = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'clicks' order by ordinal_position`,
    );
    expect(rows.rows.map((r) => r.column_name)).toEqual(["id", "link_id", "post_id", "referrer", "clicked_at"]);
  });
});
