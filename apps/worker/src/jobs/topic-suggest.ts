// 08:00 KST — suggest topic candidates (pending; a person approves them in /admin/topics).
// Sources: a season keyword calendar and each category's Coupang best sellers.
import { rescoreTopics, shortenProductKeyword } from "@repo/content";
import { getSettings, schema } from "@repo/db";
import { and, asc, count, desc, eq, gte, isNotNull } from "drizzle-orm";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

/**
 * Season keywords by KST month. A keyword goes to our category linked to its Coupang best-category
 * id (step 9-4); the slug is the fallback for categories without a link (dev seed, old data).
 */
const SEASON: Record<number, { keyword: string; coupang: number; category: string }[]> = {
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

  type Candidate = { keyword: string; categoryId: number | null; source: "season" | "best"; score: number };
  const candidates: Candidate[] = (SEASON[month] ?? []).map((s, i) => ({
    keyword: s.keyword,
    categoryId: byCoupang.get(String(s.coupang)) ?? bySlug.get(s.category) ?? null,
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
  for (const c of categories.filter((x) => x.coupangCategoryId !== null)) {
    if (out.length >= max) break;
    const best = await coupang.bestCategories(Number(c.coupangCategoryId), { limit: 5 });
    best.forEach((p, i) => {
      // Full product names make poor topics: keep a short keyword, skip what is left too short.
      const keyword = shortenProductKeyword(p.productName);
      if (keyword.length < 2) return;
      pick({ keyword, categoryId: c.id, source: "best", score: Math.max(0, 0.6 - i * 0.05) });
    });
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
 * second run the same day adds nothing). Collection and drafting follow; drafts still need a person.
 */
async function autoApproveTopics({ db }: JobDeps, now: Date): Promise<number> {
  const { topicAutoApproveDaily: daily, topicAutoApproveMinScorePct: minPct } = await getSettings(db);
  if (daily <= 0) return 0;
  const dayStart = new Date(`${kstDate(now)}T00:00:00+09:00`);
  const [done] = await db.select({ n: count() }).from(schema.topics).where(gte(schema.topics.autoApprovedAt, dayStart));
  const remaining = daily - Number(done?.n ?? 0);
  if (remaining <= 0) return 0;
  const picks = await db
    .select({ id: schema.topics.id })
    .from(schema.topics)
    .where(and(eq(schema.topics.status, "pending"), isNotNull(schema.topics.categoryId), gte(schema.topics.score, minPct / 100)))
    .orderBy(desc(schema.topics.score), asc(schema.topics.id))
    .limit(remaining);
  for (const p of picks) {
    await db
      .update(schema.topics)
      .set({ status: "approved", autoApprovedAt: now })
      .where(and(eq(schema.topics.id, p.id), eq(schema.topics.status, "pending")));
  }
  return picks.length;
}
