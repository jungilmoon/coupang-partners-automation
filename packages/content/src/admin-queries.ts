// Read/write helpers for the admin screens (step 5). DB only: no Coupang or LLM calls.
import { schema, type PostStatus, type TopicStatus } from "@repo/db";
import { and, asc, desc, eq, gte, ilike, inArray, lt, sql } from "drizzle-orm";
import { allChecksPassed, type CheckId } from "./checks";
import type { ContentDb, PostType } from "./db";
import { loadDraftForReview } from "./review";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDay = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

export async function listReviewQueue(db: ContentDb, { now = new Date() }: { now?: Date } = {}) {
  const posts = await db
    .select({
      id: schema.posts.id,
      title: schema.posts.title,
      status: schema.posts.status,
      updatedAt: schema.posts.updatedAt,
      sampleReviewAt: schema.posts.sampleReviewAt,
    })
    .from(schema.posts)
    .where(inArray(schema.posts.status, ["draft", "in_review"]))
    // Step 15: drafts held for a sample review first.
    .orderBy(sql`${schema.posts.sampleReviewAt} is null`, desc(schema.posts.updatedAt), desc(schema.posts.id));

  const out: {
    id: number;
    title: string;
    status: PostStatus;
    updatedAt: Date;
    sampleReviewAt: Date | null;
    passed: boolean;
    failedChecks: CheckId[];
    formatError: boolean;
  }[] = [];
  for (const p of posts) {
    const view = await loadDraftForReview(db, p.id, { now });
    const formatError = !view?.draft;
    out.push({
      ...p,
      passed: !formatError && allChecksPassed(view!.checks),
      failedChecks: formatError ? [] : view!.checks.filter((c) => !c.passed).map((c) => c.id),
      formatError,
    });
  }
  return out;
}

/** Page sizes an admin list may use; anything else falls back to the first. */
export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

function pageWindow(total: number, page: number | undefined, pageSize: number | undefined) {
  const size = (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize as number) ? pageSize! : PAGE_SIZE_OPTIONS[0];
  const pageCount = Math.max(1, Math.ceil(total / size));
  const current = Number.isInteger(page) ? Math.min(Math.max(page!, 1), pageCount) : 1;
  return { pageSize: size, pageCount, page: current, offset: (current - 1) * size };
}

const postListColumns = {
  id: schema.posts.id,
  title: schema.posts.title,
  slug: schema.posts.slug,
  status: schema.posts.status,
  scheduledAt: schema.posts.scheduledAt,
  publishedAt: schema.posts.publishedAt,
};
const postListOrder = [
  sql`coalesce(${schema.posts.scheduledAt}, ${schema.posts.publishedAt}) desc nulls last`,
  desc(schema.posts.id),
];

export async function listPostsByStatus(db: ContentDb, statuses: PostStatus[]) {
  if (statuses.length === 0) return [];
  return db
    .select(postListColumns)
    .from(schema.posts)
    .where(inArray(schema.posts.status, statuses))
    .orderBy(...postListOrder);
}

/** listPostsByStatus, one page at a time (page size from PAGE_SIZE_OPTIONS). */
export async function pagePostsByStatus(
  db: ContentDb,
  statuses: PostStatus[],
  { page, pageSize }: { page?: number; pageSize?: number },
) {
  const where = statuses.length > 0 ? inArray(schema.posts.status, statuses) : sql`false`;
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`count(*)::int` }).from(schema.posts).where(where);
  const w = pageWindow(total, page, pageSize);
  const items =
    total === 0
      ? []
      : await db.select(postListColumns).from(schema.posts).where(where).orderBy(...postListOrder).limit(w.pageSize).offset(w.offset);
  return { items, total, page: w.page, pageCount: w.pageCount, pageSize: w.pageSize };
}

const TOPIC_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** [start, end) of a KST day as instants; null for a malformed day. */
function kstDayRange(day: string | undefined): [Date, Date] | null {
  if (!day || !TOPIC_DAY_RE.test(day)) return null;
  const start = new Date(`${day}T00:00:00+09:00`);
  if (Number.isNaN(start.getTime())) return null;
  return [start, new Date(start.getTime() + 24 * 3_600_000)];
}

/** Topics grouped by the KST day they were made, newest day first; order inside a day is kept. */
export function groupTopicsByDay<T extends { createdAt: Date }>(topics: T[]): { date: string; topics: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const t of topics) {
    const day = kstDay(t.createdAt);
    groups.set(day, [...(groups.get(day) ?? []), t]);
  }
  return [...groups].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, list]) => ({ date, topics: list }));
}

/** The KST days that have topics (with the status filter), newest first. */
export async function listTopicDays(db: ContentDb, { status, limit = 30 }: { status?: TopicStatus; limit?: number }) {
  const day = sql<string>`to_char(${schema.topics.createdAt} at time zone 'Asia/Seoul', 'YYYY-MM-DD')`;
  const rows = await db
    .select({ date: day, count: sql<number>`count(*)::int` })
    .from(schema.topics)
    .where(status ? eq(schema.topics.status, status) : undefined)
    .groupBy(day)
    .orderBy(desc(day))
    .limit(limit);
  return rows.map((r) => ({ date: r.date, count: Number(r.count) }));
}

export async function listTopics(db: ContentDb, { status, date }: { status?: TopicStatus; date?: string } = {}) {
  const range = kstDayRange(date);
  return db
    .select({
      id: schema.topics.id,
      title: schema.topics.title,
      keyword: schema.topics.keyword,
      source: schema.topics.source,
      status: schema.topics.status,
      score: schema.topics.score,
      baseScore: schema.topics.baseScore,
      scoreReason: schema.topics.scoreReason,
      autoApprovedAt: schema.topics.autoApprovedAt,
      categoryId: schema.topics.categoryId,
      categoryName: schema.categories.name,
      createdAt: schema.topics.createdAt,
    })
    .from(schema.topics)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.topics.categoryId))
    .where(
      and(
        status ? eq(schema.topics.status, status) : undefined,
        range ? gte(schema.topics.createdAt, range[0]) : undefined,
        range ? lt(schema.topics.createdAt, range[1]) : undefined,
      ),
    )
    .orderBy(desc(schema.topics.score), asc(schema.topics.id));
}

export async function setTopicStatus(db: ContentDb, topicId: number, status: TopicStatus): Promise<void> {
  await db.update(schema.topics).set({ status }).where(eq(schema.topics.id, topicId));
}

export async function createTopic(
  db: ContentDb,
  { title, keyword, categoryId }: { title: string; keyword: string; categoryId: number | null },
): Promise<number> {
  const t = title.trim();
  const k = keyword.trim();
  if (!t || !k) throw new Error("title and keyword are required");
  const [row] = await db
    .insert(schema.topics)
    .values({ title: t, keyword: k, categoryId, source: "manual", status: "pending" })
    .returning({ id: schema.topics.id });
  return row!.id;
}

const productColumns = {
  id: schema.products.id,
  name: schema.products.name,
  price: schema.products.price,
  isRocket: schema.products.isRocket,
  isAvailable: schema.products.isAvailable,
  triedByMe: schema.products.triedByMe,
  lastCheckedAt: schema.products.lastCheckedAt,
  categoryId: schema.products.categoryId,
  categoryName: schema.categories.name,
  source: schema.products.source,
  linkCount: sql<number>`(select count(*)::int from "links" l where l."product_id" = "products"."id")`,
};

export async function listProducts(db: ContentDb, { categoryId }: { categoryId?: number } = {}) {
  const products = await db
    .select(productColumns)
    .from(schema.products)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
    .where(categoryId === undefined ? undefined : eq(schema.products.categoryId, categoryId))
    .orderBy(asc(schema.products.id));
  return withPriceHistory(db, products);
}

export const PRODUCTS_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];

/** Admin product pool: name search (case-insensitive, literal), newest first, 20 per page. */
export async function searchProducts(db: ContentDb, { query = "", page = 1 }: { query?: string; page?: number } = {}) {
  const q = query.trim();
  const where = q ? ilike(schema.products.name, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined;
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.products)
    .where(where);
  const w = pageWindow(total, page, PRODUCTS_PAGE_SIZE);
  const products = await db
    .select(productColumns)
    .from(schema.products)
    .leftJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
    .where(where)
    .orderBy(desc(schema.products.id))
    .limit(w.pageSize)
    .offset(w.offset);
  return { items: await withPriceHistory(db, products), total, page: w.page, pageCount: w.pageCount, pageSize: w.pageSize };
}

async function withPriceHistory<T extends { id: number }>(db: ContentDb, products: T[]) {
  if (products.length === 0) return [];
  const history = await db
    .select({ productId: schema.productPrices.productId, price: schema.productPrices.price, checkedAt: schema.productPrices.checkedAt })
    .from(schema.productPrices)
    .where(inArray(schema.productPrices.productId, products.map((p) => p.id)))
    .orderBy(desc(schema.productPrices.checkedAt), desc(schema.productPrices.id));
  const byProduct = new Map<number, { price: number; checkedAt: Date }[]>();
  for (const h of history) {
    const list = byProduct.get(h.productId) ?? [];
    if (list.length < 5) list.push({ price: h.price, checkedAt: h.checkedAt });
    byProduct.set(h.productId, list);
  }
  return products.map((p) => ({ ...p, prices: byProduct.get(p.id) ?? [] }));
}

export async function setTriedByMe(db: ContentDb, productId: number, value: boolean): Promise<void> {
  await db.update(schema.products).set({ triedByMe: value }).where(eq(schema.products.id, productId));
}

export async function listPrompts(db: ContentDb, postType: PostType) {
  return db
    .select()
    .from(schema.prompts)
    .where(eq(schema.prompts.postType, postType))
    .orderBy(desc(schema.prompts.version));
}

export async function dashboardSummary(db: ContentDb, { now }: { now: Date }) {
  const today = kstDay(now);
  const yesterday = kstDay(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const count = sql<number>`count(*)::int`;

  const [[queue], [scheduled], [report], [calls], [failed]] = await Promise.all([
    db.select({ n: count }).from(schema.posts).where(inArray(schema.posts.status, ["draft", "in_review"])),
    db
      .select({ n: count })
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.status, "scheduled"),
          sql`to_char((${schema.posts.scheduledAt} at time zone 'Asia/Seoul'), 'YYYY-MM-DD') = ${today}`,
        ),
      ),
    db
      .select({
        clicks: sql<number>`coalesce(sum(${schema.reportDaily.clicks}), 0)::int`,
        orders: sql<number>`coalesce(sum(${schema.reportDaily.orders}), 0)::int`,
        commission: sql<number>`coalesce(sum(${schema.reportDaily.commission}), 0)::int`,
      })
      .from(schema.reportDaily)
      .where(eq(schema.reportDaily.date, yesterday)),
    db
      .select({ n: count })
      .from(schema.apiUsage)
      .where(and(eq(schema.apiUsage.provider, "coupang"), gte(schema.apiUsage.calledAt, hourAgo))),
    db
      .select({ n: count })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.status, "failed"), gte(schema.jobs.startedAt, dayAgo))),
  ]);

  return {
    reviewQueue: Number(queue?.n ?? 0),
    scheduledToday: Number(scheduled?.n ?? 0),
    yesterday: {
      clicks: Number(report?.clicks ?? 0),
      orders: Number(report?.orders ?? 0),
      commission: Number(report?.commission ?? 0),
    },
    coupangCallsLastHour: Number(calls?.n ?? 0),
    failedJobs24h: Number(failed?.n ?? 0),
  };
}

/** Recent batch runs for /admin/jobs, newest first. */
export async function listJobRuns(db: ContentDb, { limit = 50 }: { limit?: number } = {}) {
  return db
    .select({
      id: schema.jobs.id,
      name: schema.jobs.name,
      status: schema.jobs.status,
      trigger: schema.jobs.trigger,
      attempt: schema.jobs.attempt,
      startedAt: schema.jobs.startedAt,
      finishedAt: schema.jobs.finishedAt,
      error: schema.jobs.error,
      detail: schema.jobs.detail,
    })
    .from(schema.jobs)
    .orderBy(desc(schema.jobs.startedAt), desc(schema.jobs.id))
    .limit(limit);
}
