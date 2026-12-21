// Keywords the 08:00 topic job suggests from (2026-12-21, operator decision): season keywords per
// KST month and evergreen keywords for all year. They live in `topic_keywords` and are edited in
// /admin/topics/keywords, so a change needs no deploy. The worker installs the code defaults once.
import { schema, type TopicKeywordKind } from "@repo/db";
import { and, asc, eq, isNull, max, sql } from "drizzle-orm";
import type { ContentDb } from "./db";

/** Coupang's search keyword limit (@repo/coupang TOPIC_KEYWORD_MAX); the DB checks it too. */
export const TOPIC_KEYWORD_MAX = 50;

export class TopicKeywordInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicKeywordInputError";
  }
}

export type TopicKeywordInput = { kind: TopicKeywordKind; month: number | null; keyword: string; categoryId: number | null };

export type TopicKeywordRow = {
  id: number;
  kind: TopicKeywordKind;
  month: number | null;
  keyword: string;
  categoryId: number | null;
  categoryName: string | null;
  enabled: boolean;
  position: number;
  /** When a topic last used this keyword (any status): the topic job skips it for 30 days after. */
  lastSuggestedAt: Date | null;
};

/** Trimmed, single spaces: how a keyword is stored. */
const clean = (k: string) => k.trim().replace(/\s+/g, " ");
/** How two keywords are compared (the topic job's own rule): case and spaces ignored. */
export const topicKeywordKey = (k: string) => clean(k).toLowerCase();

const sameList = (kind: TopicKeywordKind, month: number | null) =>
  and(eq(schema.topicKeywords.kind, kind), month === null ? isNull(schema.topicKeywords.month) : eq(schema.topicKeywords.month, month));

/**
 * Installs the default keywords, once ever: only while settings.topic_keywords_installed_at is
 * empty, so an operator who deleted keywords never gets them back. Returns how many it inserted.
 */
export async function installTopicKeywords(db: ContentDb, defaults: readonly TopicKeywordInput[]): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.insert(schema.settings).values({ id: 1 }).onConflictDoNothing();
    const claimed = await tx
      .update(schema.settings)
      .set({ topicKeywordsInstalledAt: new Date() })
      .where(and(eq(schema.settings.id, 1), isNull(schema.settings.topicKeywordsInstalledAt)))
      .returning({ id: schema.settings.id });
    if (claimed.length === 0 || defaults.length === 0) return 0;
    const rows = defaults.map((d, i) => ({ kind: d.kind, month: d.month, keyword: clean(d.keyword), categoryId: d.categoryId, position: i }));
    const inserted = await tx.insert(schema.topicKeywords).values(rows).onConflictDoNothing().returning({ id: schema.topicKeywords.id });
    return inserted.length;
  });
}

/** Enabled keywords of one list, in order: what the topic job suggests from. */
export async function activeTopicKeywords(
  db: ContentDb,
  { kind, month = null }: { kind: TopicKeywordKind; month?: number | null },
): Promise<{ keyword: string; categoryId: number | null }[]> {
  return db
    .select({ keyword: schema.topicKeywords.keyword, categoryId: schema.topicKeywords.categoryId })
    .from(schema.topicKeywords)
    .where(and(sameList(kind, month), eq(schema.topicKeywords.enabled, true)))
    .orderBy(asc(schema.topicKeywords.position), asc(schema.topicKeywords.id));
}

/** Every keyword, by kind, month and order, for the admin page. */
export async function listTopicKeywords(db: ContentDb): Promise<TopicKeywordRow[]> {
  const k = schema.topicKeywords;
  const rows = await db
    .select({
      id: k.id,
      kind: k.kind,
      month: k.month,
      keyword: k.keyword,
      categoryId: k.categoryId,
      categoryName: schema.categories.name,
      enabled: k.enabled,
      position: k.position,
    })
    .from(k)
    .leftJoin(schema.categories, eq(schema.categories.id, k.categoryId))
    .orderBy(asc(k.kind), asc(k.month), asc(k.position), asc(k.id));
  const keyExpr = sql<string>`lower(regexp_replace(btrim(${schema.topics.keyword}), '\\s+', ' ', 'g'))`;
  const used = await db
    .select({ key: keyExpr, last: max(schema.topics.createdAt) })
    .from(schema.topics)
    .groupBy(keyExpr);
  const lastByKey = new Map(used.map((u) => [u.key, u.last ? new Date(u.last) : null]));
  return rows.map((r) => ({ ...r, lastSuggestedAt: lastByKey.get(topicKeywordKey(r.keyword)) ?? null }));
}

/** Adds a keyword at the end of its list. Throws TopicKeywordInputError (Korean) on bad input. */
export async function addTopicKeyword(db: ContentDb, input: TopicKeywordInput): Promise<number> {
  const keyword = clean(input.keyword);
  if (!keyword) throw new TopicKeywordInputError("키워드를 입력하세요.");
  if (keyword.length > TOPIC_KEYWORD_MAX) throw new TopicKeywordInputError(`키워드는 ${TOPIC_KEYWORD_MAX}자까지 쓸 수 있습니다.`);
  const month = input.kind === "season" ? input.month : null;
  if (input.kind === "season" && !(Number.isInteger(month) && month! >= 1 && month! <= 12)) {
    throw new TopicKeywordInputError("시즌 키워드는 1~12월 중 하나에 넣어야 합니다.");
  }
  if (input.kind === "evergreen" && input.month !== null) throw new TopicKeywordInputError("상시 키워드에는 달이 없습니다.");
  if (input.categoryId !== null) {
    const [c] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.id, input.categoryId));
    if (!c) throw new TopicKeywordInputError("없는 카테고리입니다.");
  }
  const existing = await db
    .select({ keyword: schema.topicKeywords.keyword, position: schema.topicKeywords.position })
    .from(schema.topicKeywords)
    .where(sameList(input.kind, month));
  if (existing.some((e) => topicKeywordKey(e.keyword) === topicKeywordKey(keyword))) {
    throw new TopicKeywordInputError(`"${keyword}"는 이미 이 목록에 있습니다.`);
  }
  const position = existing.reduce((m, e) => Math.max(m, e.position + 1), 0);
  const [row] = await db
    .insert(schema.topicKeywords)
    .values({ kind: input.kind, month, keyword, categoryId: input.categoryId, position })
    .returning({ id: schema.topicKeywords.id });
  return row!.id;
}

export async function setTopicKeywordEnabled(db: ContentDb, id: number, enabled: boolean): Promise<void> {
  await db.update(schema.topicKeywords).set({ enabled }).where(eq(schema.topicKeywords.id, id));
}

export async function deleteTopicKeyword(db: ContentDb, id: number): Promise<void> {
  await db.delete(schema.topicKeywords).where(eq(schema.topicKeywords.id, id));
}
