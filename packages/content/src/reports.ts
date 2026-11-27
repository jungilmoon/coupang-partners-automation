// Performance reports (step 8). Clicks come from our /go log; orders and commission come from the
// Coupang orders report (report_orders), matched to posts by product: each order row is split
// across the posts whose /go links for that product were clicked in the range, by click share.
// Orders with no such click are "unattributed" (direct links, deals/category pages, ...).
import { schema } from "@repo/db";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { ContentDb } from "./db";

export type DateRange = { from: string; to: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDay = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
const rate = (orders: number, clicks: number) => (clicks > 0 ? round(orders / clicks, 4) : null);
const NO_CATEGORY = "분류 없음";

export function defaultRange(now: Date, days = 14): DateRange {
  const to = kstDay(now);
  return { from: addDays(to, -(days - 1)), to };
}

const clickDay = sql<string>`to_char((${schema.clicks.clickedAt} at time zone 'Asia/Seoul'), 'YYYY-MM-DD')`;
const clickInRange = (r: DateRange) => sql`${clickDay} between ${r.from} and ${r.to}`;

interface Attribution {
  /** postId → clicks in range */
  postClicks: Map<number, number>;
  /** postId → attributed orders / commission (unrounded) */
  postOrders: Map<number, { orders: number; commission: number }>;
  /** unattributed orders by product category (null = unknown product or no category) */
  unattributed: Map<number | null, { orders: number; commission: number }>;
}

async function attribute(db: ContentDb, range: DateRange): Promise<Attribution> {
  const clickRows = await db
    .select({ postId: schema.clicks.postId, productId: schema.links.productId, n: sql<number>`count(*)::int` })
    .from(schema.clicks)
    .innerJoin(schema.links, eq(schema.links.id, schema.clicks.linkId))
    .where(and(clickInRange(range), isNotNull(schema.clicks.postId)))
    .groupBy(schema.clicks.postId, schema.links.productId);

  const postClicks = new Map<number, number>();
  const clicksByProduct = new Map<number, Map<number, number>>();
  for (const r of clickRows) {
    const n = Number(r.n);
    postClicks.set(r.postId!, (postClicks.get(r.postId!) ?? 0) + n);
    const m = clicksByProduct.get(r.productId) ?? new Map<number, number>();
    m.set(r.postId!, (m.get(r.postId!) ?? 0) + n);
    clicksByProduct.set(r.productId, m);
  }

  const orderRows = await db
    .select()
    .from(schema.reportOrders)
    .where(sql`${schema.reportOrders.date} between ${range.from} and ${range.to}`);
  const coupangIds = [...new Set(orderRows.map((o) => o.coupangProductId))];
  const products = coupangIds.length
    ? await db
        .select({ id: schema.products.id, coupangProductId: schema.products.coupangProductId, categoryId: schema.products.categoryId })
        .from(schema.products)
        .where(inArray(schema.products.coupangProductId, coupangIds))
    : [];
  const productByCoupangId = new Map(products.map((p) => [p.coupangProductId, p]));

  const postOrders = new Map<number, { orders: number; commission: number }>();
  const unattributed = new Map<number | null, { orders: number; commission: number }>();
  for (const o of orderRows) {
    const product = productByCoupangId.get(o.coupangProductId);
    const byPost = product ? clicksByProduct.get(product.id) : undefined;
    const total = byPost ? [...byPost.values()].reduce((a, b) => a + b, 0) : 0;
    if (byPost && total > 0) {
      for (const [postId, n] of byPost) {
        const acc = postOrders.get(postId) ?? { orders: 0, commission: 0 };
        acc.orders += (o.quantity * n) / total;
        acc.commission += (o.commission * n) / total;
        postOrders.set(postId, acc);
      }
    } else {
      const key = product?.categoryId ?? null;
      const acc = unattributed.get(key) ?? { orders: 0, commission: 0 };
      acc.orders += o.quantity;
      acc.commission += o.commission;
      unattributed.set(key, acc);
    }
  }
  return { postClicks, postOrders, unattributed };
}

export async function reportByPost(db: ContentDb, range: DateRange) {
  const a = await attribute(db, range);
  const ids = [...new Set([...a.postClicks.keys(), ...a.postOrders.keys()])];
  const posts = ids.length
    ? await db
        .select({
          id: schema.posts.id,
          title: schema.posts.title,
          slug: schema.posts.slug,
          status: schema.posts.status,
          categoryName: schema.categories.name,
        })
        .from(schema.posts)
        .leftJoin(schema.categories, eq(schema.categories.id, schema.posts.categoryId))
        .where(inArray(schema.posts.id, ids))
    : [];
  const rows = posts
    .map((p) => {
      const clicks = a.postClicks.get(p.id) ?? 0;
      const o = a.postOrders.get(p.id) ?? { orders: 0, commission: 0 };
      return {
        postId: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        categoryName: p.categoryName ?? null,
        clicks,
        orders: round(o.orders, 2),
        commission: Math.round(o.commission),
        conversionRate: rate(round(o.orders, 2), clicks),
      };
    })
    .sort((x, y) => y.commission - x.commission || y.clicks - x.clicks || x.postId - y.postId);

  let uo = 0;
  let uc = 0;
  for (const v of a.unattributed.values()) {
    uo += v.orders;
    uc += v.commission;
  }
  return { rows, unattributed: { orders: round(uo, 2), commission: Math.round(uc) } };
}

/** Per category: attributed post numbers by post category + unattributed by product category. */
async function categoryTotals(db: ContentDb, range: DateRange) {
  const a = await attribute(db, range);
  const ids = [...new Set([...a.postClicks.keys(), ...a.postOrders.keys()])];
  const postCategory = new Map<number, number | null>();
  if (ids.length) {
    for (const p of await db.select({ id: schema.posts.id, categoryId: schema.posts.categoryId }).from(schema.posts).where(inArray(schema.posts.id, ids))) {
      postCategory.set(p.id, p.categoryId);
    }
  }
  const totals = new Map<number | null, { clicks: number; orders: number; commission: number }>();
  const acc = (key: number | null) => {
    if (!totals.has(key)) totals.set(key, { clicks: 0, orders: 0, commission: 0 });
    return totals.get(key)!;
  };
  for (const id of ids) {
    const t = acc(postCategory.get(id) ?? null);
    t.clicks += a.postClicks.get(id) ?? 0;
    const o = a.postOrders.get(id);
    if (o) {
      t.orders += o.orders;
      t.commission += o.commission;
    }
  }
  for (const [key, v] of a.unattributed) {
    const t = acc(key);
    t.orders += v.orders;
    t.commission += v.commission;
  }
  return totals;
}

export async function reportByCategory(db: ContentDb, range: DateRange) {
  const totals = await categoryTotals(db, range);
  const categories = await db.select({ id: schema.categories.id, name: schema.categories.name }).from(schema.categories);
  const nameOf = new Map(categories.map((c) => [c.id, c.name]));
  return [...totals.entries()]
    .map(([categoryId, t]) => ({
      categoryId,
      categoryName: categoryId === null ? NO_CATEGORY : (nameOf.get(categoryId) ?? NO_CATEGORY),
      clicks: t.clicks,
      orders: round(t.orders, 2),
      commission: Math.round(t.commission),
      conversionRate: rate(round(t.orders, 2), t.clicks),
    }))
    .sort((x, y) => y.commission - x.commission || y.clicks - x.clicks);
}

export async function dailySeries(db: ContentDb, range: DateRange) {
  const clickRows = await db
    .select({ day: clickDay, n: sql<number>`count(*)::int` })
    .from(schema.clicks)
    .where(clickInRange(range))
    .groupBy(clickDay);
  const orderRows = await db
    .select({
      day: schema.reportOrders.date,
      orders: sql<number>`coalesce(sum(${schema.reportOrders.quantity}), 0)::int`,
      commission: sql<number>`coalesce(sum(${schema.reportOrders.commission}), 0)::int`,
    })
    .from(schema.reportOrders)
    .where(sql`${schema.reportOrders.date} between ${range.from} and ${range.to}`)
    .groupBy(schema.reportOrders.date);
  const clicks = new Map(clickRows.map((r) => [r.day, Number(r.n)]));
  const orders = new Map(orderRows.map((r) => [r.day, r]));

  const out: { date: string; clicks: number; orders: number; commission: number }[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
    const o = orders.get(d);
    out.push({ date: d, clicks: clicks.get(d) ?? 0, orders: Number(o?.orders ?? 0), commission: Number(o?.commission ?? 0) });
  }
  return out;
}

const DIRECT = "(직접·알 수 없음)";

export async function referrerBreakdown(db: ContentDb, range: DateRange) {
  const rows = await db
    .select({ referrer: schema.clicks.referrer, n: sql<number>`count(*)::int` })
    .from(schema.clicks)
    .where(clickInRange(range))
    .groupBy(schema.clicks.referrer);
  const bySource = new Map<string, number>();
  for (const r of rows) {
    let source = DIRECT;
    if (r.referrer) {
      try {
        source = new URL(r.referrer).hostname || DIRECT;
      } catch {
        source = DIRECT;
      }
    }
    bySource.set(source, (bySource.get(source) ?? 0) + Number(r.n));
  }
  return [...bySource.entries()].map(([source, clicks]) => ({ source, clicks })).sort((a, b) => b.clicks - a.clicks || a.source.localeCompare(b.source));
}

/** 0..1 per category: commission share of the best category (clicks when no commission at all). */
export async function categoryPerformance(db: ContentDb, { now, days = 14 }: { now: Date; days?: number }) {
  const totals = await categoryTotals(db, defaultRange(now, days));
  const categories = await db
    .select({ id: schema.categories.id, name: schema.categories.name })
    .from(schema.categories)
    .orderBy(schema.categories.id);
  const rows = categories.map((c) => {
    const t = totals.get(c.id);
    return { categoryId: c.id, categoryName: c.name, commission: Math.round(t?.commission ?? 0), clicks: t?.clicks ?? 0 };
  });
  const maxCommission = Math.max(0, ...rows.map((r) => r.commission));
  const maxClicks = Math.max(0, ...rows.map((r) => r.clicks));
  return rows.map((r) => ({
    ...r,
    index: maxCommission > 0 ? r.commission / maxCommission : maxClicks > 0 ? r.clicks / maxClicks : 0,
  }));
}

/** Pending topics: score = min(1, base_score + weight × category index), with a Korean reason. */
export async function rescoreTopics(db: ContentDb, { now, weight = 0.3 }: { now: Date; weight?: number }) {
  const perf = await categoryPerformance(db, { now, days: 14 });
  const ranked = [...perf].filter((p) => p.index > 0).sort((a, b) => b.index - a.index);
  const indexOf = new Map(perf.map((p) => [p.categoryId, p.index]));
  const rankOf = new Map(ranked.map((p, i) => [p.categoryId, i + 1]));

  const pending = await db
    .select({ id: schema.topics.id, baseScore: schema.topics.baseScore, categoryId: schema.topics.categoryId })
    .from(schema.topics)
    .where(eq(schema.topics.status, "pending"));
  for (const t of pending) {
    const index = t.categoryId === null ? 0 : (indexOf.get(t.categoryId) ?? 0);
    const bonus = weight * index;
    const score = round(Math.min(1, t.baseScore + bonus), 4);
    const reason =
      index > 0
        ? `카테고리 성과 +${bonus.toFixed(2)} (지난 14일 ${rankOf.get(t.categoryId!)}위)`
        : "성과 데이터 없음 (카테고리 성과 +0.00)";
    await db.update(schema.topics).set({ score, scoreReason: reason }).where(eq(schema.topics.id, t.id));
  }
  return { updated: pending.length };
}

/** CSV for Excel: UTF-8 BOM, CRLF, RFC 4180 quoting. */
export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    let s = String(v);
    // Text a spreadsheet would run as a formula gets a leading apostrophe (numbers stay as they are).
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => cell(c.label)).join(","), ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
