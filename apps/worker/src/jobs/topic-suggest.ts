// 08:00 KST — suggest topic candidates (pending; a person approves them in /admin/topics).
// Sources, in order: a season keyword calendar, each category's Coupang best sellers, and an
// evergreen keyword list. It never creates zero topics (2026-12-14: one day it did, and the whole
// pipeline stopped).
import { rescoreTopics, shortenProductKeyword } from "@repo/content";
import { CoupangApiError, RateLimitDeferredError } from "@repo/coupang";
import { getSettings, schema } from "@repo/db";
import { and, asc, count, desc, eq, gte, isNotNull, max as maxOf, ne, notExists, sql } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { EVERGREEN_TOPICS } from "./evergreen-topics";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

/**
 * Season keywords by KST month. A keyword goes to our category linked to its Coupang best-category
 * id (step 9-4); the slug is the fallback for categories without a link (dev seed, old data).
 */
export const SEASON_KEYWORDS: Readonly<Record<number, { keyword: string; coupang: number; category: string }[]>> = {
  1: [{ keyword: "가습기", coupang: 1016, category: "living" }, { keyword: "전기요", coupang: 1016, category: "living" }, { keyword: "아기 체온계", coupang: 1011, category: "baby" }],
  2: [{ keyword: "제습기", coupang: 1016, category: "living" }, { keyword: "새학기 가방", coupang: 1021, category: "living" }, { keyword: "보조배터리", coupang: 1016, category: "digital" }],
  3: [{ keyword: "공기청정기", coupang: 1016, category: "living" }, { keyword: "캠핑 의자", coupang: 1017, category: "camping" }, { keyword: "무선 이어폰", coupang: 1016, category: "digital" }],
  4: [{ keyword: "캠핑 테이블", coupang: 1017, category: "camping" }, { keyword: "휴대용 유모차", coupang: 1011, category: "baby" }, { keyword: "전기포트", coupang: 1013, category: "kitchen" }],
  5: [{ keyword: "아이스박스", coupang: 1017, category: "camping" }, { keyword: "선풍기", coupang: 1016, category: "living" }, { keyword: "에어프라이어", coupang: 1013, category: "kitchen" }],
  6: [{ keyword: "제습기", coupang: 1016, category: "living" }, { keyword: "써큘레이터", coupang: 1016, category: "living" }, { keyword: "아기 욕조", coupang: 1011, category: "baby" }],
  7: [{ keyword: "선풍기", coupang: 1016, category: "living" }, { keyword: "아이스박스", coupang: 1017, category: "camping" }, { keyword: "휴대용 선풍기", coupang: 1016, category: "digital" }],
  8: [{ keyword: "제습기", coupang: 1016, category: "living" }, { keyword: "캠핑 랜턴", coupang: 1017, category: "camping" }, { keyword: "무선 핸드블렌더", coupang: 1013, category: "kitchen" }],
  9: [{ keyword: "원터치 텐트", coupang: 1017, category: "camping" }, { keyword: "기계식 키보드", coupang: 1016, category: "digital" }, { keyword: "수유 쿠션", coupang: 1011, category: "baby" }],
  10: [{ keyword: "침낭", coupang: 1017, category: "camping" }, { keyword: "전기요", coupang: 1016, category: "living" }, { keyword: "웹캠", coupang: 1016, category: "digital" }],
  11: [{ keyword: "전기요", coupang: 1016, category: "living" }, { keyword: "가습기", coupang: 1016, category: "living" }, { keyword: "동계 침낭", coupang: 1017, category: "camping" }, { keyword: "온수매트", coupang: 1014, category: "living" }],
  12: [{ keyword: "가습기", coupang: 1016, category: "living" }, { keyword: "온수매트", coupang: 1014, category: "living" }, { keyword: "아기 체온계", coupang: 1011, category: "baby" }],
};

const EVERGREEN_SCORE = 0.6;

/** The list starting at position `offset` (mod length), wrapping around. */
function rotate<T>(list: readonly T[], offset: number): T[] {
  if (list.length === 0) return [];
  const start = ((offset % list.length) + list.length) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}

const norm = (k: string) => k.trim().toLowerCase().replace(/\s+/g, " ");
const DAY_MS = 24 * 60 * 60 * 1000;

export async function runTopicSuggest(deps: JobDeps, { max = 5 }: { max?: number } = {}): Promise<JobDetail> {
  const { db, coupang } = deps;
  const now = deps.now();
  const month = Number(kstDate(now).slice(5, 7));

  const recent = await db
    .select({ keyword: schema.topics.keyword })
    .from(schema.topics)
    .where(gte(schema.topics.createdAt, new Date(now.getTime() - 30 * DAY_MS)));
  const taken = new Set(recent.map((r) => norm(r.keyword)));

  const categories = await db
    .select({ id: schema.categories.id, slug: schema.categories.slug, coupangCategoryId: schema.categories.coupangCategoryId })
    .from(schema.categories);
  const bySlug = new Map(categories.map((c) => [c.slug, c.id]));
  const byCoupang = new Map(categories.filter((c) => c.coupangCategoryId !== null).map((c) => [c.coupangCategoryId!, c.id]));

  type Candidate = { keyword: string; categoryId: number | null; source: "season" | "best" | "evergreen"; score: number };
  const categoryOf = (coupang: number | null, slug: string) =>
    (coupang !== null ? byCoupang.get(String(coupang)) : undefined) ?? bySlug.get(slug) ?? null;
  // Rotate by KST day so the best-seller calls and evergreen picks do not always start at the same category.
  const day = Math.floor(Date.parse(`${kstDate(now)}T00:00:00Z`) / DAY_MS);
  const candidates: Candidate[] = (SEASON_KEYWORDS[month] ?? []).map((s, i) => ({
    keyword: s.keyword,
    categoryId: categoryOf(s.coupang, s.category),
    source: "season",
    score: Math.max(0, 0.8 - i * 0.05),
  }));

  const out: Candidate[] = [];
  const pick = (c: Candidate) => {
    const key = norm(c.keyword);
    if (out.length >= max || taken.has(key)) return;
    taken.add(key);
    out.push(c);
  };
  candidates.forEach(pick);

  // Best sellers: one call per category with a Coupang category id, only while slots remain.
  // A failing call is skipped; at the hourly limit we stop calling and fill from the evergreen list.
  const linked = rotate(categories.filter((x) => x.coupangCategoryId !== null), day);
  for (const c of linked) {
    if (out.length >= max) break;
    let best;
    try {
      best = await coupang.bestCategories(Number(c.coupangCategoryId), { limit: 5 });
    } catch (e) {
      // Our hourly limit, or Coupang saying we hit theirs (it suspends keys for 24h): stop calling.
      if (e instanceof RateLimitDeferredError || (e instanceof CoupangApiError && e.httpStatus === 429)) break;
      console.warn(`[topic-suggest] best sellers of category ${c.id} failed: ${sanitizeError(e)}`);
      continue;
    }
    best.forEach((p, i) => {
      // Full product names make poor topics: keep a short keyword, skip what is left too short.
      const keyword = shortenProductKeyword(p.productName);
      if (keyword.length < 2) return;
      pick({ keyword, categoryId: c.id, source: "best", score: Math.max(0, 0.6 - i * 0.05) });
    });
  }

  // Evergreen keywords fill what is left (no Coupang call).
  for (const e of rotate(EVERGREEN_TOPICS, day)) {
    if (out.length >= max) break;
    pick({ keyword: e.keyword, categoryId: categoryOf(e.coupang, e.category), source: "evergreen", score: EVERGREEN_SCORE });
  }

  // Last resort: every keyword was used in the last 30 days. Re-suggest the evergreen keyword whose
  // latest topic is the oldest, so a day never ends with zero topics.
  if (out.length === 0 && max > 0) {
    const used = await db
      .select({ keyword: schema.topics.keyword, last: maxOf(schema.topics.createdAt) })
      .from(schema.topics)
      .groupBy(schema.topics.keyword);
    const lastUsed = new Map<string, number>();
    for (const u of used) {
      const key = norm(u.keyword);
      const t = u.last ? new Date(u.last).getTime() : 0;
      lastUsed.set(key, Math.max(lastUsed.get(key) ?? 0, t));
    }
    const [oldest] = [...rotate(EVERGREEN_TOPICS, day)].sort(
      (a, b) => (lastUsed.get(norm(a.keyword)) ?? 0) - (lastUsed.get(norm(b.keyword)) ?? 0),
    );
    if (oldest) {
      out.push({ keyword: oldest.keyword, categoryId: categoryOf(oldest.coupang, oldest.category), source: "evergreen", score: EVERGREEN_SCORE });
    }
  }

  if (out.length > 0) {
    await db.insert(schema.topics).values(
      out.map((c) => ({
        title: `${c.keyword} 고르는 법`,
        keyword: c.keyword,
        categoryId: c.categoryId,
        source: c.source,
        status: "pending" as const,
        score: c.score,
        baseScore: c.score,
        createdAt: now,
      })),
    );
  }
  // Re-rank every pending topic with the last 14 days of category performance (step 8).
  await rescoreTopics(db, { now });
  const autoApproved = await autoApproveTopics(deps, now);
  return { created: out.length, ...(autoApproved > 0 ? { autoApproved } : {}) };
}

/**
 * Step 9-9 (off by default): approve the best pending topics that have a category and reach the
 * minimum score, at most `topicAutoApproveDaily` per KST day (counted by auto_approved_at, so a
 * second run the same day adds nothing), spread over categories (`busyCategories`). Collection and
 * drafting follow.
 */
async function autoApproveTopics({ db }: JobDeps, now: Date): Promise<number> {
  const { topicAutoApproveDaily: daily, topicAutoApproveMinScorePct: minPct } = await getSettings(db);
  if (daily <= 0) return 0;
  const dayStart = new Date(`${kstDate(now)}T00:00:00+09:00`);
  const [done] = await db.select({ n: count() }).from(schema.topics).where(gte(schema.topics.autoApprovedAt, dayStart));
  const remaining = daily - Number(done?.n ?? 0);
  if (remaining <= 0) return 0;
  const candidates = await db
    .select({ id: schema.topics.id, categoryId: schema.topics.categoryId })
    .from(schema.topics)
    .where(and(eq(schema.topics.status, "pending"), isNotNull(schema.topics.categoryId), gte(schema.topics.score, minPct / 100)))
    .orderBy(desc(schema.topics.score), asc(schema.topics.id));
  // Spread over categories (2026-12-20): one a day per category, none for a category that already
  // has TOPIC_CATEGORY_RECENT_MAX recent posts or approved topics still waiting for one.
  const busy = await busyCategories(db, now, dayStart);
  const picks: { id: number }[] = [];
  for (const c of candidates) {
    if (picks.length >= remaining) break;
    if (busy.has(c.categoryId!)) continue;
    picks.push(c);
    busy.add(c.categoryId!);
  }
  for (const p of picks) {
    await db
      .update(schema.topics)
      .set({ status: "approved", autoApprovedAt: now })
      .where(and(eq(schema.topics.id, p.id), eq(schema.topics.status, "pending")));
  }
  return picks.length;
}

export const TOPIC_CATEGORY_RECENT_DAYS = 7;
export const TOPIC_CATEGORY_RECENT_MAX = 2;

/**
 * Categories auto-approval leaves alone today: one already auto-approved today, or the recent load
 * (posts made in the last 7 days, unpublished ones aside, plus approved topics without a post yet)
 * has reached the maximum. A person can still approve any topic.
 */
export async function busyCategories(db: JobDeps["db"], now: Date, dayStart: Date): Promise<Set<number>> {
  const t = schema.topics;
  const p = schema.posts;
  const since = new Date(now.getTime() - TOPIC_CATEGORY_RECENT_DAYS * 24 * 3_600_000);
  const load = new Map<number, number>();
  const add = (id: number | null, n: number) => {
    if (id !== null) load.set(id, (load.get(id) ?? 0) + n);
  };
  const recentPosts = await db
    .select({ categoryId: p.categoryId, n: count() })
    .from(p)
    .where(and(isNotNull(p.categoryId), gte(p.createdAt, since), ne(p.status, "unpublished")))
    .groupBy(p.categoryId);
  for (const r of recentPosts) add(r.categoryId, Number(r.n));
  const waiting = await db
    .select({ categoryId: t.categoryId, n: count() })
    .from(t)
    .where(and(eq(t.status, "approved"), isNotNull(t.categoryId), notExists(db.select({ one: sql`1` }).from(p).where(eq(p.topicId, t.id)))))
    .groupBy(t.categoryId);
  for (const r of waiting) add(r.categoryId, Number(r.n));
  const busy = new Set([...load].filter(([, n]) => n >= TOPIC_CATEGORY_RECENT_MAX).map(([id]) => id));
  const today = await db
    .selectDistinct({ categoryId: t.categoryId })
    .from(t)
    .where(and(gte(t.autoApprovedAt, dayStart), isNotNull(t.categoryId)));
  for (const r of today) busy.add(r.categoryId!);
  return busy;
}

export { EVERGREEN_TOPICS };
