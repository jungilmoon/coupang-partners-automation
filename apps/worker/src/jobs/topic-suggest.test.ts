// 08:00 KST topic suggestions: season calendar + category best sellers, at most 5 a day.
import { schema } from "@repo/db";
import { asc, gt } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { NOW, apiUsageCount, createSeededDb, makeDeps, type TestDb } from "../test-helpers";
import { runTopicSuggest } from "./index";

const DAY = 24 * 3_600_000;
const SEED_TOPIC_COUNT = 5;

async function newTopics(db: TestDb, afterId = SEED_TOPIC_COUNT) {
  return db.select().from(schema.topics).where(gt(schema.topics.id, afterId)).orderBy(asc(schema.topics.id));
}

const norm = (k: string) => k.trim().toLowerCase();

describe("runTopicSuggest", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("creates up to 5 pending topics from the season calendar and category best sellers", async () => {
    const detail = await runTopicSuggest(makeDeps(db));
    const created = await newTopics(db);
    expect(detail.created).toBe(created.length);
    expect(created.length).toBeGreaterThan(0);
    expect(created.length).toBeLessThanOrEqual(5);
    for (const t of created) {
      expect(t.status).toBe("pending");
      expect(["season", "best"]).toContain(t.source);
      expect(t.keyword.trim().length).toBeGreaterThan(0);
      expect(t.title.trim().length).toBeGreaterThan(0);
      expect(t.title).toContain(t.keyword);
      expect(t.score).toBeGreaterThanOrEqual(0);
      expect(t.score).toBeLessThanOrEqual(1);
    }
  });

  it("gives best-seller topics the category they came from", async () => {
    await runTopicSuggest(makeDeps(db));
    const categoryIds = new Set((await db.select().from(schema.categories)).map((c) => c.id));
    for (const t of (await newTopics(db)).filter((x) => x.source === "best")) {
      expect(t.categoryId).not.toBeNull();
      expect(categoryIds.has(t.categoryId!)).toBe(true);
    }
  });

  it("never creates more than max topics", async () => {
    const detail = await runTopicSuggest(makeDeps(db), { max: 2 });
    expect(detail.created).toBeLessThanOrEqual(2);
    expect((await newTopics(db)).length).toBe(detail.created);
  });

  it("calls bestcategories at most once per category with a Coupang category id", async () => {
    await runTopicSuggest(makeDeps(db));
    expect(await apiUsageCount(db, { endpoint: "bestcategories" })).toBeLessThanOrEqual(5);
    expect(await apiUsageCount(db, { endpoint: "search" })).toBe(0);
  });

  it("still suggests season topics when no category has a Coupang category id (and calls nothing)", async () => {
    await db.update(schema.categories).set({ coupangCategoryId: null });
    const detail = await runTopicSuggest(makeDeps(db));
    expect(detail.created).toBeGreaterThan(0);
    expect((await newTopics(db)).every((t) => t.source === "season")).toBe(true);
    expect(await apiUsageCount(db, { endpoint: "bestcategories" })).toBe(0);
  });

  it("never duplicates a keyword (case-insensitive), also against seed topics and across runs", async () => {
    await runTopicSuggest(makeDeps(db));
    const second = await runTopicSuggest(makeDeps(db));
    expect(second.created).toBeLessThanOrEqual(5);
    const all = await db.select().from(schema.topics);
    const keys = all.map((t) => norm(t.keyword));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("skips keywords used by any topic created in the last 30 days, whatever its status", async () => {
    await runTopicSuggest(makeDeps(db));
    const firstKeywords = (await newTopics(db)).map((t) => t.keyword);
    expect(firstKeywords.length).toBeGreaterThan(0);

    const fresh = await createSeededDb();
    await fresh.insert(schema.topics).values(
      firstKeywords.map((k) => ({
        title: `${k.toUpperCase()} 지난 주제`,
        keyword: k.toUpperCase(),
        source: "manual" as const,
        status: "rejected" as const,
        createdAt: new Date(NOW.getTime() - 10 * DAY),
      })),
    );
    const blockedFrom = SEED_TOPIC_COUNT + firstKeywords.length;
    await runTopicSuggest(makeDeps(fresh));
    const again = (await newTopics(fresh, blockedFrom)).map((t) => norm(t.keyword));
    for (const k of firstKeywords) expect(again).not.toContain(norm(k));
  });

  it("allows a keyword again once its last topic is older than 30 days", async () => {
    await runTopicSuggest(makeDeps(db));
    const firstKeywords = (await newTopics(db)).map((t) => t.keyword);

    const fresh = await createSeededDb();
    await fresh.insert(schema.topics).values(
      firstKeywords.map((k) => ({
        title: `${k} 오래된 주제`,
        keyword: k,
        source: "manual" as const,
        status: "rejected" as const,
        createdAt: new Date(NOW.getTime() - 40 * DAY),
      })),
    );
    await runTopicSuggest(makeDeps(fresh));
    const again = (await newTopics(fresh, SEED_TOPIC_COUNT + firstKeywords.length)).map((t) => t.keyword);
    expect(again.sort()).toEqual([...firstKeywords].sort());
  });
});
