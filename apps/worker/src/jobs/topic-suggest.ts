// 08:00 KST — suggest topic candidates (pending; a person approves them in /admin/topics).
// Sources: a season keyword calendar and each category's Coupang best sellers.
import { rescoreTopics } from "@repo/content";
import { schema } from "@repo/db";
import { gte } from "drizzle-orm";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

/** Season keywords by KST month, with the category slug they belong to. */
const SEASON: Record<number, { keyword: string; category: string }[]> = {
  1: [{ keyword: "가습기", category: "living" }, { keyword: "전기요", category: "living" }, { keyword: "아기 체온계", category: "baby" }],
  2: [{ keyword: "제습기", category: "living" }, { keyword: "새학기 가방", category: "living" }, { keyword: "보조배터리", category: "digital" }],
  3: [{ keyword: "공기청정기", category: "living" }, { keyword: "캠핑 의자", category: "camping" }, { keyword: "무선 이어폰", category: "digital" }],
  4: [{ keyword: "캠핑 테이블", category: "camping" }, { keyword: "휴대용 유모차", category: "baby" }, { keyword: "전기포트", category: "kitchen" }],
  5: [{ keyword: "아이스박스", category: "camping" }, { keyword: "선풍기", category: "living" }, { keyword: "에어프라이어", category: "kitchen" }],
  6: [{ keyword: "제습기", category: "living" }, { keyword: "써큘레이터", category: "living" }, { keyword: "아기 욕조", category: "baby" }],
  7: [{ keyword: "선풍기", category: "living" }, { keyword: "아이스박스", category: "camping" }, { keyword: "휴대용 선풍기", category: "digital" }],
  8: [{ keyword: "제습기", category: "living" }, { keyword: "캠핑 랜턴", category: "camping" }, { keyword: "무선 핸드블렌더", category: "kitchen" }],
  9: [{ keyword: "원터치 텐트", category: "camping" }, { keyword: "기계식 키보드", category: "digital" }, { keyword: "수유 쿠션", category: "baby" }],
  10: [{ keyword: "침낭", category: "camping" }, { keyword: "전기요", category: "living" }, { keyword: "웹캠", category: "digital" }],
  11: [{ keyword: "전기요", category: "living" }, { keyword: "가습기", category: "living" }, { keyword: "동계 침낭", category: "camping" }, { keyword: "온수매트", category: "living" }],
  12: [{ keyword: "가습기", category: "living" }, { keyword: "온수매트", category: "living" }, { keyword: "아기 체온계", category: "baby" }],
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

  type Candidate = { keyword: string; categoryId: number | null; source: "season" | "best"; score: number };
  const candidates: Candidate[] = (SEASON[month] ?? []).map((s, i) => ({
    keyword: s.keyword,
    categoryId: bySlug.get(s.category) ?? null,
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
    best.forEach((p, i) => pick({ keyword: p.productName, categoryId: c.id, source: "best", score: Math.max(0, 0.6 - i * 0.05) }));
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
  return { created: out.length };
}
