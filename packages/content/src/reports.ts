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

/**
 * Pending topics: score = min(1, base_score + weight × site index + videoWeight × video index), with
 * a Korean reason ("카테고리 성과 — 사이트 +0.12 (지난 14일 2위) · 영상 +0.08 (1위)"). Step 14 added
 * the video part (short-form funnel by category).
 */
export async function rescoreTopics(db: ContentDb, { now, weight = 0.3, videoWeight = 0.2 }: { now: Date; weight?: number; videoWeight?: number }) {
  const perf = await categoryPerformance(db, { now, days: 14 });
  const video = await videoPerformanceByCategory(db, { now, days: 14 });
  const rankMap = (rows: { categoryId: number; index: number }[]) =>
    new Map([...rows].filter((r) => r.index > 0).sort((a, b) => b.index - a.index).map((r, i) => [r.categoryId, i + 1]));
  const siteIndex = new Map(perf.map((p) => [p.categoryId, p.index]));
  const siteRank = rankMap(perf);
  const videoIndex = new Map(video.map((v) => [v.categoryId, v.index]));
  const videoRank = rankMap(video);

  const pending = await db
    .select({ id: schema.topics.id, baseScore: schema.topics.baseScore, categoryId: schema.topics.categoryId })
    .from(schema.topics)
    .where(eq(schema.topics.status, "pending"));
  for (const t of pending) {
    const site = t.categoryId === null ? 0 : (siteIndex.get(t.categoryId) ?? 0);
    const vid = t.categoryId === null ? 0 : (videoIndex.get(t.categoryId) ?? 0);
    const siteBonus = weight * site;
    const videoBonus = videoWeight * vid;
    const score = round(Math.min(1, t.baseScore + siteBonus + videoBonus), 4);
    const parts = [
      site > 0 ? `사이트 +${siteBonus.toFixed(2)} (지난 14일 ${siteRank.get(t.categoryId!)}위)` : null,
      vid > 0 ? `영상 +${videoBonus.toFixed(2)} (${videoRank.get(t.categoryId!)}위)` : null,
    ].filter(Boolean);
    const reason = parts.length > 0 ? `카테고리 성과 — ${parts.join(" · ")}` : "성과 데이터 없음 (카테고리 성과 +0.00)";
    await db.update(schema.topics).set({ score, scoreReason: reason }).where(eq(schema.topics.id, t.id));
  }
  return { updated: pending.length };
}

// --- Step 14: the short-form funnel (platform views → /v visits → product clicks → orders) ---

const SOCIAL_FUNNEL_PLATFORMS = ["youtube", "threads", "instagram", "tiktok", "naver_clip"] as const;
type FunnelPlatform = (typeof SOCIAL_FUNNEL_PLATFORMS)[number];

/** A /go click made on a /v landing: the referrer is stored as origin + path ("…/v/K7P"). */
const videoCodeOfClick = sql<string | null>`upper(substring(${schema.clicks.referrer} from '/v/([A-Za-z0-9]{3})/?$'))`;

/** Latest views per video and platform (newest snapshot of each post up to `to`). */
async function viewsByVideo(db: ContentDb, to: string) {
  const s = schema.socialPostStats;
  const rows = await db
    .selectDistinctOn([s.socialPostId], { socialPostId: s.socialPostId, views: s.views, videoId: schema.socialPosts.videoId, platform: schema.socialPosts.platform })
    .from(s)
    .innerJoin(schema.socialPosts, eq(schema.socialPosts.id, s.socialPostId))
    .where(and(sql`${s.date} <= ${to}`, isNotNull(s.views)))
    .orderBy(s.socialPostId, sql`${s.date} desc`);
  const out = new Map<number, Record<FunnelPlatform, number | null>>();
  for (const r of rows) {
    const platform = r.platform as FunnelPlatform;
    if (!(SOCIAL_FUNNEL_PLATFORMS as readonly string[]).includes(platform)) continue;
    const acc = out.get(r.videoId) ?? { youtube: null, threads: null, instagram: null, tiktok: null, naver_clip: null };
    acc[platform] = (acc[platform] ?? 0) + (r.views ?? 0);
    out.set(r.videoId, acc);
  }
  return out;
}

async function visitsByVideo(db: ContentDb, range: DateRange) {
  const rows = await db
    .select({ videoId: schema.videoVisits.videoId, n: sql<number>`coalesce(sum(${schema.videoVisits.count}), 0)::int` })
    .from(schema.videoVisits)
    .where(sql`${schema.videoVisits.date} between ${range.from} and ${range.to}`)
    .groupBy(schema.videoVisits.videoId);
  return new Map(rows.map((r) => [r.videoId, Number(r.n)]));
}

/** /v clicks per video code, and orders split by the click share of each product (all clicks count). */
async function videoClicksAndOrders(db: ContentDb, range: DateRange) {
  const vClicks = await db
    .select({ code: videoCodeOfClick, productId: schema.links.productId, n: sql<number>`count(*)::int` })
    .from(schema.clicks)
    .innerJoin(schema.links, eq(schema.links.id, schema.clicks.linkId))
    .where(and(clickInRange(range), sql`${videoCodeOfClick} is not null`))
    .groupBy(videoCodeOfClick, schema.links.productId);
  const allByProduct = await db
    .select({ productId: schema.links.productId, n: sql<number>`count(*)::int` })
    .from(schema.clicks)
    .innerJoin(schema.links, eq(schema.links.id, schema.clicks.linkId))
    .where(clickInRange(range))
    .groupBy(schema.links.productId);
  const totalClicks = new Map(allByProduct.map((r) => [r.productId, Number(r.n)]));

  const clicks = new Map<string, number>();
  const byProduct = new Map<number, Map<string, number>>();
  for (const r of vClicks) {
    if (!r.code) continue;
    const n = Number(r.n);
    clicks.set(r.code, (clicks.get(r.code) ?? 0) + n);
    const m = byProduct.get(r.productId) ?? new Map<string, number>();
    m.set(r.code, (m.get(r.code) ?? 0) + n);
    byProduct.set(r.productId, m);
  }

  const orders = new Map<string, { orders: number; commission: number }>();
  if (byProduct.size > 0) {
    const orderRows = await db
      .select({ coupangProductId: schema.reportOrders.coupangProductId, quantity: schema.reportOrders.quantity, commission: schema.reportOrders.commission, productId: schema.products.id })
      .from(schema.reportOrders)
      .innerJoin(schema.products, eq(schema.products.coupangProductId, schema.reportOrders.coupangProductId))
      .where(and(sql`${schema.reportOrders.date} between ${range.from} and ${range.to}`, inArray(schema.products.id, [...byProduct.keys()])));
    for (const o of orderRows) {
      const m = byProduct.get(o.productId);
      const total = totalClicks.get(o.productId) ?? 0;
      if (!m || total <= 0) continue;
      for (const [code, n] of m) {
        const acc = orders.get(code) ?? { orders: 0, commission: 0 };
        acc.orders += (o.quantity * n) / total;
        acc.commission += (o.commission * n) / total;
        orders.set(code, acc);
      }
    }
  }
  return { clicks, orders };
}

export interface VideoFunnelRow {
  videoId: number;
  code: string;
  title: string;
  categoryId: number | null;
  categoryName: string;
  views: Record<FunnelPlatform, number | null>;
  totalViews: number;
  visits: number;
  clicks: number;
  orders: number;
  commission: number;
}

/**
 * Per finished video: platform views (latest snapshot up to the range end), /v visits and /v
 * product clicks in the range, and the orders/commission those clicks earned (click share).
 */
export async function videoFunnel(db: ContentDb, range: DateRange): Promise<VideoFunnelRow[]> {
  const videos = await db
    .select({
      id: schema.videos.id,
      code: schema.videos.code,
      title: schema.posts.title,
      categoryId: schema.posts.categoryId,
      categoryName: schema.categories.name,
      createdAt: schema.videos.createdAt,
    })
    .from(schema.videos)
    .innerJoin(schema.posts, eq(schema.posts.id, schema.videos.postId))
    .leftJoin(schema.categories, eq(schema.categories.id, schema.posts.categoryId))
    .where(inArray(schema.videos.status, ["in_review", "distributed"]))
    .orderBy(sql`${schema.videos.createdAt} desc`, sql`${schema.videos.id} desc`);
  const [views, visits, co] = await Promise.all([viewsByVideo(db, range.to), visitsByVideo(db, range), videoClicksAndOrders(db, range)]);
  return videos.map((v) => {
    const pv = views.get(v.id) ?? { youtube: null, threads: null, instagram: null, tiktok: null, naver_clip: null };
    const o = co.orders.get(v.code) ?? { orders: 0, commission: 0 };
    return {
      videoId: v.id,
      code: v.code,
      title: v.title,
      categoryId: v.categoryId,
      categoryName: v.categoryName ?? NO_CATEGORY,
      views: pv,
      totalViews: Object.values(pv).reduce<number>((a, b) => a + (b ?? 0), 0),
      visits: visits.get(v.id) ?? 0,
      clicks: co.clicks.get(v.code) ?? 0,
      orders: round(o.orders, 2),
      commission: Math.round(o.commission),
    };
  });
}

/** The funnel summed per category (for the report and the weekly score). */
export function funnelByCategory(rows: VideoFunnelRow[]) {
  const by = new Map<number | null, { categoryId: number | null; categoryName: string; videos: number; totalViews: number; visits: number; clicks: number; orders: number; commission: number }>();
  for (const r of rows) {
    const acc = by.get(r.categoryId) ?? { categoryId: r.categoryId, categoryName: r.categoryName, videos: 0, totalViews: 0, visits: 0, clicks: 0, orders: 0, commission: 0 };
    acc.videos += 1;
    acc.totalViews += r.totalViews;
    acc.visits += r.visits;
    acc.clicks += r.clicks;
    acc.orders = round(acc.orders + r.orders, 2);
    acc.commission += r.commission;
    by.set(r.categoryId, acc);
  }
  return [...by.values()].sort((a, b) => b.commission - a.commission || b.clicks - a.clicks || b.totalViews - a.totalViews);
}

/**
 * 0..1 per category: (/v visits + 5 × /v clicks) ÷ platform views over the last `days`, relative
 * to the best category. 0 when a category's videos have no views yet.
 */
export async function videoPerformanceByCategory(db: ContentDb, { now, days = 14 }: { now: Date; days?: number }) {
  const totals = funnelByCategory(await videoFunnel(db, defaultRange(now, days)));
  const raw = totals
    .filter((t) => t.categoryId !== null)
    .map((t) => ({
      categoryId: t.categoryId as number,
      categoryName: t.categoryName,
      totalViews: t.totalViews,
      visits: t.visits,
      clicks: t.clicks,
      value: t.totalViews > 0 ? (t.visits + 5 * t.clicks) / t.totalViews : 0,
    }));
  const best = Math.max(0, ...raw.map((r) => r.value));
  return raw.map(({ value, ...r }) => ({ ...r, index: best > 0 ? value / best : 0 }));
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
