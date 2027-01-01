import { PGlite } from "@electric-sql/pglite";
import { and, count, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "./schema";
import { POST_STATUSES, POST_STATUS_LABELS, VIDEO_STATUSES, VIDEO_STATUS_LABELS } from "./labels";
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
  // Step 15: machine vs human verdicts (agreement rate).
  "automation_decisions",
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
  "report_orders",
  "settings",
  // Step 13 (plan data model): connected accounts and uploads.
  "social_accounts",
  "social_post_stats",
  "social_posts",
  "stock_clips",
  "topic_keywords",
  "topics",
  "video_references",
  // 2027-01-01: posts whose video the automation still has to make.
  "video_tasks",
  // Step 14: /v visit counts (numbers only, no visitor data).
  "video_visits",
  "videos",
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

  it("create the tables of the plan's data model (incl. deals, report_orders, social_accounts, social_posts) plus api_cache, settings, video_references and videos", async () => {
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

  // Step 11-1
  it("define the video status enum in pipeline order, with Korean labels", async () => {
    const rows = await db.execute<{ v: string }>(sql`select unnest(enum_range(null::video_status))::text as v`);
    expect(rows.rows.map((r) => r.v)).toEqual(["script", "rendering", "in_review", "distributed", "failed"]);
    expect(rows.rows.map((r) => r.v)).toEqual([...VIDEO_STATUSES]);
    expect(VIDEO_STATUS_LABELS).toEqual({
      script: "대본",
      rendering: "렌더링 중",
      in_review: "완성(검수 대기)",
      distributed: "배포됨",
      failed: "실패",
    });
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

describe("seed demo performance data (step 8)", () => {
  // 2026-11-27 12:00 KST: demo data must fall in the 14 KST days 2026-11-14 .. 2026-11-27.
  const NOW = new Date("2026-11-27T03:00:00Z");
  const FROM = new Date("2026-11-14T00:00:00+09:00");
  const TO_EXCLUSIVE = new Date("2026-11-28T00:00:00+09:00");
  const kstDate = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await seed(db, { now: NOW });
  });

  async function perfCounts() {
    return {
      clicks: await tableCount(db, schema.clicks),
      reportOrders: await tableCount(db, schema.reportOrders),
      reportDaily: await tableCount(db, schema.reportDaily),
      topics: await tableCount(db, schema.topics),
      categories: await tableCount(db, schema.categories),
      products: await tableCount(db, schema.products),
      posts: await tableCount(db, schema.posts),
    };
  }

  it("inserts some clicks, report_orders and report_daily rows", async () => {
    expect(await tableCount(db, schema.clicks)).toBeGreaterThan(0);
    expect(await tableCount(db, schema.reportOrders)).toBeGreaterThan(0);
    expect(await tableCount(db, schema.reportDaily)).toBeGreaterThan(0);
  });

  it("is idempotent in counts when run twice with the same now", async () => {
    const first = await perfCounts();
    await seed(db, { now: NOW });
    expect(await perfCounts()).toEqual(first);
  });

  it("puts every click inside the last 14 KST days of now", async () => {
    const all = await db.select().from(schema.clicks);
    const inRange = await db
      .select()
      .from(schema.clicks)
      .where(and(gte(schema.clicks.clickedAt, FROM), lt(schema.clicks.clickedAt, TO_EXCLUSIVE)));
    expect(inRange.length).toBe(all.length);
  });

  it("clicks the published air-fryer-guide links mostly with post_id set", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const withPost = await db.select().from(schema.clicks).where(eq(schema.clicks.postId, post!.id));
    const all = await db.select().from(schema.clicks);
    expect(withPost.length).toBeGreaterThan(all.length / 2);
    const links = new Set(
      (await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, post!.id))).map((pp) => pp.linkId),
    );
    for (const c of withPost) expect(links.has(c.linkId)).toBe(true);
    // Only air-fryer-guide is published, so no other post gets clicks.
    expect(all.every((c) => c.postId === null || c.postId === post!.id)).toBe(true);
  });

  it("has some clicks without a post on a camping product link", async () => {
    const rows = await db
      .select({ id: schema.clicks.id })
      .from(schema.clicks)
      .innerJoin(schema.links, eq(schema.links.id, schema.clicks.linkId))
      .innerJoin(schema.products, eq(schema.products.id, schema.links.productId))
      .innerJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
      .where(and(isNull(schema.clicks.postId), eq(schema.categories.slug, "camping")));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("uses a few sanitized referrers (google, naver, none)", async () => {
    const refs = (await db.select().from(schema.clicks)).map((c) => c.referrer);
    expect(refs).toContain(null);
    const hosts = new Set(refs.filter((r): r is string => r !== null).map((r) => new URL(r).hostname));
    expect(hosts.has("www.google.com")).toBe(true);
    expect(hosts.has("search.naver.com")).toBe(true);
    for (const r of refs) if (r !== null) expect(r).not.toMatch(/[?#]/);
  });

  it("adds report_orders for seed kitchen products with positive commission, all inside the window", async () => {
    const orders = await db.select().from(schema.reportOrders);
    const kitchenIds = new Set(
      (
        await db
          .select({ cid: schema.products.coupangProductId })
          .from(schema.products)
          .innerJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
          .where(eq(schema.categories.slug, "kitchen"))
      ).map((p) => p.cid),
    );
    expect(orders.some((o) => kitchenIds.has(o.coupangProductId) && o.commission > 0)).toBe(true);
    for (const o of orders) {
      expect(o.date >= "2026-11-14" && o.date <= "2026-11-27").toBe(true);
      expect(o.subId).toBe("mock");
      expect(o.quantity).toBeGreaterThan(0);
      expect(o.commission).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps report_daily (sub_id mock) equal to the per-day sums of clicks and report_orders", async () => {
    const daily = await db.select().from(schema.reportDaily);
    expect(daily.length).toBeGreaterThan(0);
    const clicksByDay = new Map<string, number>();
    for (const c of await db.select().from(schema.clicks)) {
      const d = kstDate(c.clickedAt);
      clicksByDay.set(d, (clicksByDay.get(d) ?? 0) + 1);
    }
    const orders = await db.select().from(schema.reportOrders);
    for (const r of daily) {
      expect(r.subId).toBe("mock");
      const dayOrders = orders.filter((o) => o.date === r.date);
      expect(r.clicks).toBe(clicksByDay.get(r.date) ?? 0);
      expect(r.orders).toBe(dayOrders.reduce((n, o) => n + o.quantity, 0));
      expect(r.commission).toBe(dayOrders.reduce((n, o) => n + o.commission, 0));
    }
    const dailyDates = new Set(daily.map((r) => r.date));
    for (const d of clicksByDay.keys()) expect(dailyDates.has(d)).toBe(true);
    for (const o of orders) expect(dailyDates.has(o.date)).toBe(true);
  });

  it("adds one extra pending topic per category sharing one base score, with unique keywords", async () => {
    const topics = await db.select().from(schema.topics);
    const categories = await db.select().from(schema.categories);
    const keywords = topics.map((t) => t.keyword.trim().toLowerCase());
    expect(new Set(keywords).size).toBe(keywords.length);
    const pending = topics.filter((t) => t.status === "pending");
    for (const c of categories) expect(pending.some((t) => t.categoryId === c.id)).toBe(true);
    const basesPerCategory = categories.map(
      (c) => new Set(pending.filter((t) => t.categoryId === c.id).map((t) => t.baseScore.toFixed(4))),
    );
    const common = [...basesPerCategory[0]!].filter((b) => basesPerCategory.every((s) => s.has(b)));
    expect(common.length).toBeGreaterThan(0);
  });

  it("gives every seed topic a positive base score, with score not below it", async () => {
    for (const t of await db.select().from(schema.topics)) {
      expect(t.baseScore).toBeGreaterThan(0);
      expect(t.score).toBeGreaterThanOrEqual(t.baseScore - 1e-6);
      expect(t.score).toBeLessThanOrEqual(1);
    }
  });

  it("defaults now to the current time", async () => {
    const fresh = await createTestDb();
    const before = Date.now();
    await seed(fresh);
    const clicks = await fresh.select().from(schema.clicks);
    expect(clicks.length).toBeGreaterThan(0);
    for (const c of clicks) {
      expect(c.clickedAt.getTime()).toBeLessThanOrEqual(before + 60_000 + 24 * 3_600_000);
      expect(c.clickedAt.getTime()).toBeGreaterThan(before - 15 * 24 * 3_600_000);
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

  // Step 10: references are text analyses only. No column may hold a video, thumbnail, frames or transcript.
  it("stores video references without any file, thumbnail or transcript column", async () => {
    const rows = await db.execute<{ column_name: string; data_type: string }>(
      sql`select column_name, data_type from information_schema.columns where table_name = 'video_references' order by ordinal_position`,
    );
    expect(rows.rows.map((r) => r.column_name)).toEqual([
      "id",
      "youtube_video_id",
      "source",
      "keyword",
      "title",
      "channel_title",
      "duration_sec",
      "view_count",
      "published_at",
      "metadata_fetched_at",
      "status",
      "analysis",
      "model",
      "error",
      "created_at",
      "analyzed_at",
    ]);
    expect(rows.rows.some((r) => r.data_type === "bytea")).toBe(false);
  });

  // Step 11-1: videos keep our own script and object-storage URLs only; no third-party media column.
  it("stores videos with exactly the planned columns and no file column", async () => {
    const rows = await db.execute<{ column_name: string; data_type: string }>(
      sql`select column_name, data_type from information_schema.columns where table_name = 'videos' order by ordinal_position`,
    );
    expect(rows.rows.map((r) => r.column_name)).toEqual([
      "id",
      "post_id",
      "code",
      "script_json",
      "voice_url",
      "video_url",
      "duration_sec",
      "status",
      "llm_model",
      "error",
      "created_at",
      "updated_at",
      // Step 11-2: per-scene narration timing; the audio itself lives in R2 (voice_url is its key).
      "voice_json",
      // Step 11-3b: the GitHub Actions render in flight and when its MP4 arrived (files live in R2).
      "render_id",
      "rendered_at",
      // Step 12: QA measurements and report (JSON).
      "qa_json",
      // Step 14: the hook's origin, for comparing hook types.
      "hook_type",
      // Ad-style videos (2026-12-29): how it looks, and which AI pictures in R2 can be reused.
      "style",
      "ad_assets",
    ]);
    expect(rows.rows.some((r) => r.data_type === "bytea")).toBe(false);
  });

  it("allows one video per post and unique codes, defaulting to status script", async () => {
    const [cat] = await db.insert(schema.categories).values({ slug: "video-cat", name: "영상" }).returning();
    const [a, b] = await db
      .insert(schema.posts)
      .values([
        { type: "guide", slug: "video-post-a", title: "A", categoryId: cat!.id, bodyJson: {}, status: "published" },
        { type: "guide", slug: "video-post-b", title: "B", categoryId: cat!.id, bodyJson: {}, status: "published" },
      ])
      .returning();
    const [v] = await db.insert(schema.videos).values({ postId: a!.id, code: "K7P" }).returning();
    expect(v).toMatchObject({ status: "script", scriptJson: null, voiceUrl: null, videoUrl: null, error: null });
    expect(v!.updatedAt).toBeInstanceOf(Date);
    await expect(db.insert(schema.videos).values({ postId: a!.id, code: "K7Q" })).rejects.toThrow();
    await expect(db.insert(schema.videos).values({ postId: b!.id, code: "K7P" })).rejects.toThrow();

    await db.delete(schema.posts).where(eq(schema.posts.id, a!.id));
    expect(await db.select().from(schema.videos).where(eq(schema.videos.postId, a!.id))).toEqual([]);
  });

  it("rejects a duplicate YouTube video in video_references", async () => {
    await db.insert(schema.videoReferences).values({ youtubeVideoId: "dupDupDup01", source: "manual" });
    await expect(db.insert(schema.videoReferences).values({ youtubeVideoId: "dupDupDup01", source: "search" })).rejects.toThrow();
  });
});
