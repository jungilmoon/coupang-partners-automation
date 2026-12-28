// Test-only helpers for worker job tests (PGlite + seed, mock Coupang, fake LLM).
// Never imported by runtime code.
import { PGlite } from "@electric-sql/pglite";
import type { LlmClient } from "@repo/content";
import { createCoupangClientWithDb } from "@repo/coupang";
import { schema } from "@repo/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { seed } from "../../../packages/db/src/seed";

const migrationsFolder = fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url));

/** 2026-11-27 09:00 KST. Seed prices were checked 2026-11-25 09:00 KST. */
export const NOW = new Date("2026-11-27T00:00:00Z");
export const NOW_KST_DATE = "2026-11-27";
export const SEED_BASIS_DATE = "2026-11-25";

export async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

export async function createSeededDb(): Promise<TestDb> {
  const db = await createTestDb();
  await seed(db, { now: NOW }); // step 8: demo performance data relative to the fixed test clock
  return db;
}

/** A clock for the mock Coupang client: sleep() advances time instantly (never hangs a test). */
function testClock(start: Date) {
  let t = start.getTime();
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

interface FakeLlm extends LlmClient {
  readonly calls: string[];
}

/**
 * Fake LlmClient: reads the DB facts JSON from the user message and returns a valid GuideDraft
 * covering every product. The prose has no digits, no forbidden words, and is worded unlike
 * the seed posts, so it passes every automatic check.
 */
export function fakeLlm(opts: { model?: string; failWhen?: (user: string) => boolean; slug?: string } = {}): FakeLlm {
  const calls: string[] = [];
  return {
    model: opts.model ?? "fake-llm",
    calls,
    async complete({ user }) {
      calls.push(user);
      if (opts.failWhen?.(user)) throw new Error("fake LLM failure");
      const json = /```json\s*([\s\S]*?)\s*```/.exec(user)?.[1];
      if (!json) throw new Error("fake LLM: no facts JSON in the user message");
      const facts = JSON.parse(json) as { topic: { title: string; keyword: string }; products: { productId: number }[] };
      const keyword = facts.topic.keyword.trim() || "생활용품";
      return {
        title: `${keyword} 장만하기 전에 살펴볼 점`,
        summary: "포장을 풀고 바로 쓰기 쉬운지, 보관과 손질이 번거롭지 않은지를 중심으로 골라 보았습니다.",
        criteria: [
          { name: "손질 요령", description: "자주 닦아야 하는 부분이 어디인지 미리 살펴보면 오래 아껴 쓰기 좋습니다." },
          { name: "보관 자리", description: "쓰지 않을 때 둘 곳을 먼저 정해 두면 집이 덜 어수선해집니다." },
        ],
        products: facts.products.map((p) => ({
          productId: p.productId,
          pros: ["상자에서 꺼내자마자 곧바로 쓰기 쉬운 구성입니다."],
          cons: ["둘 곳을 먼저 마련해 두어야 합니다."],
          bestFor: "주말마다 바깥 나들이를 즐기는 가족",
        })),
        comparison: {
          columns: ["손질"],
          rows: facts.products.map((p) => ({ productId: p.productId, cells: ["쉬운 편"] })),
        },
        faq: [{ q: "언제 장만하면 좋을까요?", a: "필요한 때보다 조금 일찍 살펴보고 판매 페이지 안내를 꼭 확인하세요." }],
        ...(opts.slug !== undefined ? { slug: opts.slug } : {}),
      };
    },
  };
}

export function makeDeps(
  db: TestDb,
  overrides: { now?: Date; llm?: LlmClient; subId?: string; hourlyLimit?: number } = {},
) {
  const now = overrides.now ?? NOW;
  return {
    db,
    coupang: createCoupangClientWithDb(db, {
      env: { COUPANG_MOCK: "true", COUPANG_HOURLY_LIMIT: "30" },
      clock: testClock(now),
      ...(overrides.hourlyLimit !== undefined ? { hourlyLimit: overrides.hourlyLimit } : {}),
    }),
    llm: overrides.llm ?? fakeLlm(),
    now: () => now,
    revalidate: vi.fn(async () => {}),
    subId: overrides.subId ?? "mock",
  };
}

export async function postBySlug(db: TestDb, slug: string) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  if (!post) throw new Error(`no post ${slug}`);
  return post;
}

export async function postById(db: TestDb, id: number) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, id));
  if (!post) throw new Error(`no post #${id}`);
  return post;
}

export async function productIdsOfPost(db: TestDb, postId: number): Promise<number[]> {
  const rows = await db
    .select({ productId: schema.postProducts.productId })
    .from(schema.postProducts)
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(schema.postProducts.rank));
  return rows.map((r) => r.productId);
}

export async function productById(db: TestDb, id: number) {
  const [p] = await db.select().from(schema.products).where(eq(schema.products.id, id));
  if (!p) throw new Error(`no product #${id}`);
  return p;
}

export async function apiUsageCount(db: TestDb, where: { provider?: string; endpoint?: string } = {}) {
  const rows = await db
    .select()
    .from(schema.apiUsage)
    .where(
      and(
        where.provider ? eq(schema.apiUsage.provider, where.provider) : undefined,
        where.endpoint ? eq(schema.apiUsage.endpoint, where.endpoint) : undefined,
      ),
    );
  return rows.length;
}

export async function categoryIdBySlug(db: TestDb, slug: string): Promise<number> {
  const [c] = await db.select().from(schema.categories).where(eq(schema.categories.slug, slug));
  if (!c) throw new Error(`no category ${slug}`);
  return c.id;
}

/**
 * A post as runCollectProducts leaves it: status products_collected, empty body,
 * seed products of one category (price-checked 2026-11-25) with their seed links.
 */
export async function insertCollectedPost(
  db: TestDb,
  v: { slug: string; title: string; topicId?: number | null; categorySlug: string; count?: number; createdAt?: Date },
): Promise<number> {
  const categoryId = await categoryIdBySlug(db, v.categorySlug);
  const products = await db
    .select()
    .from(schema.products)
    .where(eq(schema.products.categoryId, categoryId))
    .orderBy(asc(schema.products.id))
    .limit(v.count ?? 5);
  const links = await db
    .select()
    .from(schema.links)
    .where(inArray(schema.links.productId, products.map((p) => p.id)))
    .orderBy(desc(schema.links.id));
  const linkOf = new Map<number, number>();
  for (const l of links) if (!linkOf.has(l.productId)) linkOf.set(l.productId, l.id);

  const [post] = await db
    .insert(schema.posts)
    .values({
      type: "guide",
      slug: v.slug,
      title: v.title,
      categoryId,
      topicId: v.topicId ?? null,
      bodyJson: {},
      status: "products_collected",
      priceBasisDate: NOW_KST_DATE,
      ...(v.createdAt ? { createdAt: v.createdAt } : {}),
    })
    .returning({ id: schema.posts.id });
  await db.insert(schema.postProducts).values(
    products.map((p, i) => ({
      postId: post!.id,
      productId: p.id,
      linkId: linkOf.get(p.id) ?? null,
      rank: i + 1,
      pros: [],
      cons: [],
    })),
  );
  return post!.id;
}

/** Puts a post into `scheduled` at the given time (what approveDraft does, without the slot search). */
export async function schedulePost(db: TestDb, postId: number, scheduledAt: Date) {
  await db
    .update(schema.posts)
    .set({ status: "scheduled", scheduledAt, reviewedBy: "e", reviewedAt: NOW })
    .where(eq(schema.posts.id, postId));
}

export async function setDailyLimit(db: TestDb, limit: number) {
  await db
    .insert(schema.settings)
    .values({ id: 1, dailyPublishLimit: limit })
    .onConflictDoUpdate({ target: schema.settings.id, set: { dailyPublishLimit: limit } });
}

/** Gives every product of a guide a Coupang photo; the returned fetch serves them (no network). */
export async function withProductPhotos(db: TestDb, postId: number) {
  for (const id of await productIdsOfPost(db, postId)) {
    await db.update(schema.products).set({ imageUrl: `https://ads-partners.coupang.com/image1/${id}.jpg` }).where(eq(schema.products.id, id));
  }
  return async () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } });
}
