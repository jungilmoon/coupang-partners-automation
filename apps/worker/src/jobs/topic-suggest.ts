// 08:00 KST — suggest topic candidates (pending; a person approves them in /admin/topics).
// Sources, in order: a season keyword calendar, each category's Coupang best sellers, and an
// evergreen keyword list. It never creates zero topics (2026-12-14: one day it did, and the whole
// pipeline stopped).
import { TOPIC_PRICE_MAX, activeTopicKeywords, installTopicKeywords, rescoreTopics, shortenProductKeyword, type TopicKeywordInput } from "@repo/content";
import { CoupangApiError, RateLimitDeferredError } from "@repo/coupang";
import { getSettings, schema } from "@repo/db";
import { and, asc, count, desc, eq, gte, isNotNull, max as maxOf, ne, notExists, sql } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { EVERGREEN_TOPICS } from "./evergreen-topics";
import { kstDate } from "./shared";
import type { JobDeps, JobDetail } from "./types";

/**
 * Default season keywords by KST month, installed into `topic_keywords` once
 * (`ensureDefaultTopicKeywords`); after that the operator edits them in /admin/topics/keywords. A keyword goes to our category linked to its Coupang best-category
 * id (step 9-4); the slug is the fallback for categories without a link (dev seed, old data).
 */
// 2026-12-21 (operator): what people need that month, cheap everyday idea products (mostly under
// TOPIC_PRICE_MAX), spread over many categories so one auto-approval per category still fills a day.
export const SEASON_KEYWORDS: Readonly<Record<number, { keyword: string; coupang: number | null; category: string }[]>> = {
  1: [
    season("문풍지", 1015, "home-interior"),
    season("창문 단열 뽁뽁이", 1015, "home-interior"),
    season("충전식 손난로", null, "digital"),
    season("수면양말", 1014, "household"),
    season("발열 깔창", 1017, "camping-leisure"),
    season("정전기 방지 스프레이", 1014, "household"),
    season("보온 도시락", 1013, "kitchenware"),
    season("보온 텀블러", 1013, "kitchenware"),
    season("차량 성에 제거 스크래퍼", 1018, "car"),
    season("핸드크림", 1010, "beauty"),
    season("립밤", 1010, "beauty"),
    season("아기 손싸개", 1011, "baby"),
    season("강아지 패딩", 1029, "pet"),
    season("무릎담요", 1021, "office"),
    season("미니 가습기", 1016, "home-appliances"),
  ],
  2: [
    season("새학기 필통", 1021, "office"),
    season("네임 스티커", 1021, "office"),
    season("독서대", 1021, "office"),
    season("실내화 주머니", 1011, "baby"),
    season("보조배터리", null, "digital"),
    season("결로 방지 테이프", 1015, "home-interior"),
    season("옷장 제습제", 1014, "household"),
    season("차량 김서림 방지제", 1018, "car"),
    season("바디로션", 1010, "beauty"),
    season("수면 안대", 1014, "household"),
    season("전자레인지 계란찜기", 1013, "kitchenware"),
    season("고양이 스크래쳐", 1029, "pet"),
    season("신발 탈취제", 1014, "household"),
    season("정리 바구니", 1015, "home-interior"),
    season("무선 마우스", null, "digital"),
  ],
  3: [
    season("황사 마스크", 1024, "health-supplements"),
    season("코 세척기", 1024, "health-supplements"),
    season("창문 미세먼지 필터", 1015, "home-interior"),
    season("차량용 에어컨 필터", 1018, "car"),
    season("이불 압축팩", 1014, "household"),
    season("의류 수납함", 1015, "home-interior"),
    season("먼지 제거 롤러", null, "cleaning"),
    season("선크림", 1010, "beauty"),
    season("미니 화분", 1015, "home-interior"),
    season("텃밭 키트", 1020, "toys-hobby"),
    season("자전거 라이트", 1017, "camping-leisure"),
    season("물티슈 케이스", 1011, "baby"),
    season("강아지 산책 가방", 1029, "pet"),
    season("다용도 주방 집게", 1013, "kitchenware"),
    season("마스크 스트랩", 1014, "household"),
  ],
  4: [
    season("피크닉 돗자리", 1017, "camping-leisure"),
    season("접이식 보냉백", 1013, "kitchenware"),
    season("도시락통", 1013, "kitchenware"),
    season("팔토시", 1017, "camping-leisure"),
    season("선스틱", 1010, "beauty"),
    season("차량용 햇빛가리개", 1018, "car"),
    season("방충망 보수 테이프", 1015, "home-interior"),
    season("반려견 휴대용 물병", 1029, "pet"),
    season("유아 선글라스", 1011, "baby"),
    season("휴대폰 방수팩", null, "digital"),
    season("USB 미니 선풍기", 1016, "home-appliances"),
    season("운동화 세탁 솔", null, "cleaning"),
    season("비눗방울 장난감", 1020, "toys-hobby"),
    season("텀블러 세척솔", 1013, "kitchenware"),
    season("휴대용 우비", 1014, "household"),
  ],
  5: [
    season("모기 기피제", 1014, "household"),
    season("쿨토시", 1017, "camping-leisure"),
    season("휴대용 손선풍기", 1016, "home-appliances"),
    season("냉감 마스크", 1024, "health-supplements"),
    season("아이스 트레이", 1013, "kitchenware"),
    season("비눗방울 총", 1020, "toys-hobby"),
    season("차량용 햇빛가리개", 1018, "car"),
    season("방충망 테이프", 1015, "home-interior"),
    season("강아지 쿨매트", 1029, "pet"),
    season("아기 모자", 1011, "baby"),
    season("샤워 필터", 1014, "household"),
    season("메이크업 픽서", 1010, "beauty"),
    season("냉장고 정리함", 1013, "kitchenware"),
    season("캠핑 의자 쿠션", 1017, "camping-leisure"),
    season("케이블 정리 클립", null, "digital"),
  ],
  6: [
    season("제습제", 1014, "household"),
    season("곰팡이 제거제", null, "cleaning"),
    season("장우산", 1014, "household"),
    season("냉감 패드", 1015, "home-interior"),
    season("수박 칼", 1013, "kitchenware"),
    season("아이스팩", 1013, "kitchenware"),
    season("차량용 발수 코팅제", 1018, "car"),
    season("데오드란트", 1010, "beauty"),
    season("아기 모기장", 1011, "baby"),
    season("강아지 쿨조끼", 1029, "pet"),
    season("넥밴드 선풍기", 1016, "home-appliances"),
    season("휴대폰 방수팩", null, "digital"),
    season("방수 신발 커버", 1017, "camping-leisure"),
    season("빨래 건조 옷걸이", 1014, "household"),
    season("물놀이 장난감", 1020, "toys-hobby"),
  ],
  7: [
    season("모기 퇴치 팔찌", 1014, "household"),
    season("쿨토시", 1017, "camping-leisure"),
    season("냉감 이불", 1015, "home-interior"),
    season("휴대용 손선풍기", 1016, "home-appliances"),
    season("아이스 텀블러", 1013, "kitchenware"),
    season("빙수기", 1013, "kitchenware"),
    season("물놀이 튜브", 1017, "camping-leisure"),
    season("휴대폰 방수팩", null, "digital"),
    season("아기 수영모자", 1011, "baby"),
    season("워터프루프 선크림", 1010, "beauty"),
    season("강아지 아이스 매트", 1029, "pet"),
    season("차량용 시트 쿨링 커버", 1018, "car"),
    season("얼음틀", 1013, "kitchenware"),
    season("겨드랑이 땀패드", 1010, "beauty"),
    season("물총", 1020, "toys-hobby"),
  ],
  8: [
    season("모기향", 1014, "household"),
    season("옷장 제습제", 1014, "household"),
    season("아쿠아슈즈", 1017, "camping-leisure"),
    season("쿨 스카프", 1017, "camping-leisure"),
    season("수박 보관통", 1013, "kitchenware"),
    season("캠핑 모기장", 1017, "camping-leisure"),
    season("방충망 롤", 1015, "home-interior"),
    season("애프터선 진정 젤", 1010, "beauty"),
    season("새학기 필통", 1021, "office"),
    season("어린이 물통", 1011, "baby"),
    season("고양이 쿨매트", 1029, "pet"),
    season("차량용 USB 선풍기", 1018, "car"),
    season("음식물 쓰레기통", null, "cleaning"),
    season("넥밴드 선풍기", 1016, "home-appliances"),
    season("보조배터리", null, "digital"),
  ],
  9: [
    season("전 뒤집개", 1013, "kitchenware"),
    season("기름 튀김 방지망", 1013, "kitchenware"),
    season("차량용 목쿠션", 1018, "car"),
    season("트렁크 정리함", 1018, "car"),
    season("등산 스틱", 1017, "camping-leisure"),
    season("독서대", 1021, "office"),
    season("무드등", 1015, "home-interior"),
    season("립밤", 1010, "beauty"),
    season("코 세척기", 1024, "health-supplements"),
    season("고양이 장난감", 1029, "pet"),
    season("아기 수면조끼", 1011, "baby"),
    season("수납 박스", 1015, "home-interior"),
    season("보풀 제거기", 1014, "household"),
    season("무선 키보드", null, "digital"),
    season("문서 파일함", 1021, "office"),
  ],
  10: [
    season("보풀 제거기", 1014, "household"),
    season("충전식 손난로", null, "digital"),
    season("수면양말", 1014, "household"),
    season("무릎담요", 1021, "office"),
    season("보온병", 1013, "kitchenware"),
    season("할로윈 소품", 1020, "toys-hobby"),
    season("캠핑 핫팩", 1017, "camping-leisure"),
    season("문풍지", 1015, "home-interior"),
    season("미니 가습기", 1016, "home-appliances"),
    season("핸드크림", 1010, "beauty"),
    season("정전기 방지 팔찌", 1014, "household"),
    season("강아지 옷", 1029, "pet"),
    season("아기 내복", 1011, "baby"),
    season("차량 성에 커버", 1018, "car"),
    season("보습 립밤", 1010, "beauty"),
  ],
  11: [
    season("단열 뽁뽁이", 1015, "home-interior"),
    season("문풍지", 1015, "home-interior"),
    season("방풍 비닐", 1015, "home-interior"),
    season("핫팩", 1017, "camping-leisure"),
    season("발 워머", 1014, "household"),
    season("수면양말", 1014, "household"),
    season("김장 매트", 1013, "kitchenware"),
    season("김장 비닐", 1013, "kitchenware"),
    season("보온 도시락", 1013, "kitchenware"),
    season("차량 성에 제거 스크래퍼", 1018, "car"),
    season("바디로션", 1010, "beauty"),
    season("수험생 독서대", 1021, "office"),
    season("강아지 방석", 1029, "pet"),
    season("아기 보습크림", 1011, "baby"),
    season("충전식 손난로", null, "digital"),
  ],
  12: [
    season("문풍지", 1015, "home-interior"),
    season("단열 뽁뽁이", 1015, "home-interior"),
    season("충전식 손난로", null, "digital"),
    season("핫팩", 1017, "camping-leisure"),
    season("수면양말", 1014, "household"),
    season("정전기 방지 스프레이", 1014, "household"),
    season("크리스마스 트리 장식", 1020, "toys-hobby"),
    season("크리스마스 무드등", 1015, "home-interior"),
    season("보온 텀블러", 1013, "kitchenware"),
    season("차량 성에 커버", 1018, "car"),
    season("핸드크림", 1010, "beauty"),
    season("립밤", 1010, "beauty"),
    season("다이어리", 1021, "office"),
    season("강아지 크리스마스 옷", 1029, "pet"),
    season("아기 손싸개", 1011, "baby"),
  ],
};

function season(keyword: string, coupang: number | null, category: string) {
  return { keyword, coupang, category };
}

/**
 * Installs SEASON_KEYWORDS and EVERGREEN_TOPICS into `topic_keywords` the first time (never again
 * once installed). Categories are resolved now: Coupang best-category id first, then the slug.
 */
export async function ensureDefaultTopicKeywords(db: JobDeps["db"]): Promise<number> {
  const categories = await db
    .select({ id: schema.categories.id, slug: schema.categories.slug, coupangCategoryId: schema.categories.coupangCategoryId })
    .from(schema.categories);
  const bySlug = new Map(categories.map((c) => [c.slug, c.id]));
  const byCoupang = new Map(categories.filter((c) => c.coupangCategoryId !== null).map((c) => [c.coupangCategoryId!, c.id]));
  const categoryOf = (coupang: number | null, slug: string) =>
    (coupang !== null ? byCoupang.get(String(coupang)) : undefined) ?? bySlug.get(slug) ?? null;
  const defaults: TopicKeywordInput[] = [
    ...Object.entries(SEASON_KEYWORDS).flatMap(([month, list]) =>
      list.map((k) => ({ kind: "season" as const, month: Number(month), keyword: k.keyword, categoryId: categoryOf(k.coupang, k.category) })),
    ),
    ...EVERGREEN_TOPICS.map((k) => ({ kind: "evergreen" as const, month: null, keyword: k.keyword, categoryId: categoryOf(k.coupang, k.category) })),
  ];
  return installTopicKeywords(db, defaults);
}

const EVERGREEN_SCORE = 0.6;
const SEASON_SCORE_STEP = 0.02;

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

  // 2026-12-21: the keyword lists live in the DB (operator-editable); the first run installs the defaults.
  await ensureDefaultTopicKeywords(db);
  const seasonKeywords = await activeTopicKeywords(db, { kind: "season", month });
  const evergreenKeywords = await activeTopicKeywords(db, { kind: "evergreen" });
  const categories = await db
    .select({ id: schema.categories.id, coupangCategoryId: schema.categories.coupangCategoryId })
    .from(schema.categories);

  type Candidate = { keyword: string; categoryId: number | null; source: "season" | "best" | "evergreen"; score: number };
  // Rotate by KST day so the best-seller calls and evergreen picks do not always start at the same category.
  const day = Math.floor(Date.parse(`${kstDate(now)}T00:00:00Z`) / DAY_MS);
  // Scored by today's order among the unused ones (not list position), so a long month list keeps
  // its later keywords above the auto-approval minimum.
  const candidates: Candidate[] = seasonKeywords
    .filter((s) => !taken.has(norm(s.keyword)))
    .map((s, i) => ({
      keyword: s.keyword,
      categoryId: s.categoryId,
      source: "season",
      score: Math.max(0, 0.8 - i * SEASON_SCORE_STEP),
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
    // 2026-12-21: only cheap products become topics; the rank still counts from the full list.
    best.forEach((p, i) => {
      if (p.productPrice > TOPIC_PRICE_MAX) return;
      // Full product names make poor topics: keep a short keyword, skip what is left too short.
      const keyword = shortenProductKeyword(p.productName);
      if (keyword.length < 2) return;
      pick({ keyword, categoryId: c.id, source: "best", score: Math.max(0, 0.6 - i * 0.05) });
    });
  }

  // Evergreen keywords fill what is left (no Coupang call).
  for (const e of rotate(evergreenKeywords, day)) {
    if (out.length >= max) break;
    pick({ keyword: e.keyword, categoryId: e.categoryId, source: "evergreen", score: EVERGREEN_SCORE });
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
    const [oldest] = [...rotate(evergreenKeywords, day)].sort(
      (a, b) => (lastUsed.get(norm(a.keyword)) ?? 0) - (lastUsed.get(norm(b.keyword)) ?? 0),
    );
    if (oldest) {
      out.push({ keyword: oldest.keyword, categoryId: oldest.categoryId, source: "evergreen", score: EVERGREEN_SCORE });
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
 * second run the same day adds nothing), spread over categories (`categoryLoad`). Collection and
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
  // Spread over categories (2026-12-20): one a day per category, and categories with fewer than
  // TOPIC_CATEGORY_RECENT_MAX recent posts or waiting topics first.
  const { load, today } = await categoryLoad(db, now, dayStart);
  const recent = (c: { categoryId: number | null }) => load.get(c.categoryId!) ?? 0;
  const quiet = candidates.filter((c) => recent(c) < TOPIC_CATEGORY_RECENT_MAX);
  // Fill the day's number from the busy ones, the least busy first (2027-01-02: only two guides
  // came out, and so only two videos). The sort is stable, so equal loads keep the score order.
  const rest = candidates.filter((c) => recent(c) >= TOPIC_CATEGORY_RECENT_MAX).sort((a, b) => recent(a) - recent(b));
  const picks: { id: number }[] = [];
  for (const c of [...quiet, ...rest]) {
    if (picks.length >= remaining) break;
    if (today.has(c.categoryId!)) continue;
    picks.push(c);
    today.add(c.categoryId!);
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
 * What auto-approval spreads topics by: each category's recent load (posts made in the last 7 days,
 * unpublished ones aside, plus approved topics without a post yet), and the categories already
 * auto-approved today, which get no second one. A person can still approve any topic.
 */
export async function categoryLoad(
  db: JobDeps["db"],
  now: Date,
  dayStart: Date,
): Promise<{ load: Map<number, number>; today: Set<number> }> {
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
  const approvedToday = await db
    .selectDistinct({ categoryId: t.categoryId })
    .from(t)
    .where(and(gte(t.autoApprovedAt, dayStart), isNotNull(t.categoryId)));
  return { load, today: new Set(approvedToday.map((r) => r.categoryId!)) };
}

export { EVERGREEN_TOPICS };
