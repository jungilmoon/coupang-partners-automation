// 2026-12-21: the season/evergreen keyword lists live in the DB and are edited in /admin/topics/keywords.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import {
  TopicKeywordInputError,
  activeTopicKeywords,
  addTopicKeyword,
  deleteTopicKeyword,
  installTopicKeywords,
  listTopicKeywords,
  setTopicKeywordEnabled,
} from "./topic-keywords";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

let db: TestDb;
let kitchen: number;
let pet: number;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(schema.settings).values({ id: 1 });
  const rows = await db
    .insert(schema.categories)
    .values([
      { name: "주방용품", slug: "kitchenware" },
      { name: "반려동물", slug: "pet" },
    ])
    .returning({ id: schema.categories.id });
  kitchen = rows[0]!.id;
  pet = rows[1]!.id;
});

describe("installTopicKeywords", () => {
  it("inserts the defaults once, in the given order", async () => {
    const defaults = [
      { kind: "season" as const, month: 12, keyword: "문풍지", categoryId: kitchen },
      { kind: "season" as const, month: 12, keyword: "핫팩", categoryId: pet },
      { kind: "evergreen" as const, month: null, keyword: "실리콘 뚜껑", categoryId: kitchen },
    ];
    expect(await installTopicKeywords(db, defaults)).toBe(3);
    expect((await activeTopicKeywords(db, { kind: "season", month: 12 })).map((k) => k.keyword)).toEqual(["문풍지", "핫팩"]);
    expect(await activeTopicKeywords(db, { kind: "evergreen" })).toEqual([{ keyword: "실리콘 뚜껑", categoryId: kitchen }]);

    // A second call (worker restart, the next 08:00 run) adds nothing.
    expect(await installTopicKeywords(db, defaults)).toBe(0);
    expect((await listTopicKeywords(db)).length).toBe(3);
  });

  it("never reinstalls after the operator deleted every keyword", async () => {
    await installTopicKeywords(db, [{ kind: "evergreen", month: null, keyword: "세탁망", categoryId: null }]);
    for (const k of await listTopicKeywords(db)) await deleteTopicKeyword(db, k.id);
    expect(await installTopicKeywords(db, [{ kind: "evergreen", month: null, keyword: "세탁망", categoryId: null }])).toBe(0);
    expect(await listTopicKeywords(db)).toEqual([]);
  });

  it("works when the settings row does not exist yet", async () => {
    await db.delete(schema.settings);
    expect(await installTopicKeywords(db, [{ kind: "evergreen", month: null, keyword: "세탁망", categoryId: null }])).toBe(1);
  });
});

describe("addTopicKeyword", () => {
  it("adds a keyword at the end of its month, trimmed with single spaces", async () => {
    await addTopicKeyword(db, { kind: "season", month: 12, keyword: "문풍지", categoryId: kitchen });
    await addTopicKeyword(db, { kind: "season", month: 12, keyword: "  단열   뽁뽁이 ", categoryId: kitchen });
    await addTopicKeyword(db, { kind: "season", month: 1, keyword: "핫팩", categoryId: pet });
    expect((await activeTopicKeywords(db, { kind: "season", month: 12 })).map((k) => k.keyword)).toEqual(["문풍지", "단열 뽁뽁이"]);
    expect((await activeTopicKeywords(db, { kind: "season", month: 1 })).map((k) => k.keyword)).toEqual(["핫팩"]);
  });

  it("rejects a duplicate in the same list (case and spaces ignored), allows it in another month", async () => {
    await addTopicKeyword(db, { kind: "season", month: 12, keyword: "USB 허브", categoryId: kitchen });
    await expect(addTopicKeyword(db, { kind: "season", month: 12, keyword: "usb  허브", categoryId: kitchen })).rejects.toThrow(
      TopicKeywordInputError,
    );
    await addTopicKeyword(db, { kind: "season", month: 11, keyword: "USB 허브", categoryId: kitchen });
    await addTopicKeyword(db, { kind: "evergreen", month: null, keyword: "USB 허브", categoryId: kitchen });
  });

  it("rejects an empty or too long keyword, a bad month and an unknown category", async () => {
    const bad = [
      { kind: "season" as const, month: 12, keyword: "   ", categoryId: kitchen },
      { kind: "season" as const, month: 12, keyword: "가".repeat(51), categoryId: kitchen },
      { kind: "season" as const, month: 13, keyword: "핫팩", categoryId: kitchen },
      { kind: "season" as const, month: null, keyword: "핫팩", categoryId: kitchen },
      { kind: "evergreen" as const, month: 3, keyword: "핫팩", categoryId: kitchen },
      { kind: "season" as const, month: 12, keyword: "핫팩", categoryId: 99_999 },
    ];
    for (const input of bad) await expect(addTopicKeyword(db, input), JSON.stringify(input)).rejects.toThrow(TopicKeywordInputError);
    expect(await listTopicKeywords(db)).toEqual([]);
  });
});

describe("enable, disable and delete", () => {
  it("leaves disabled keywords out of the active list, keeps their place", async () => {
    const a = await addTopicKeyword(db, { kind: "evergreen", month: null, keyword: "세탁망", categoryId: kitchen });
    await addTopicKeyword(db, { kind: "evergreen", month: null, keyword: "수세미", categoryId: kitchen });
    await setTopicKeywordEnabled(db, a, false);
    expect((await activeTopicKeywords(db, { kind: "evergreen" })).map((k) => k.keyword)).toEqual(["수세미"]);
    await setTopicKeywordEnabled(db, a, true);
    expect((await activeTopicKeywords(db, { kind: "evergreen" })).map((k) => k.keyword)).toEqual(["세탁망", "수세미"]);
    await deleteTopicKeyword(db, a);
    expect((await listTopicKeywords(db)).map((k) => k.keyword)).toEqual(["수세미"]);
  });

  it("keeps a keyword when its category is deleted, without a category", async () => {
    await addTopicKeyword(db, { kind: "evergreen", month: null, keyword: "배변봉투", categoryId: pet });
    await db.delete(schema.categories).where(eq(schema.categories.id, pet));
    expect(await activeTopicKeywords(db, { kind: "evergreen" })).toEqual([{ keyword: "배변봉투", categoryId: null }]);
  });
});

describe("listTopicKeywords", () => {
  it("returns every keyword with its category name and when a topic last used it", async () => {
    await addTopicKeyword(db, { kind: "season", month: 12, keyword: "핫팩", categoryId: pet });
    await addTopicKeyword(db, { kind: "evergreen", month: null, keyword: "세탁망", categoryId: null });
    const at = new Date("2026-12-20T00:00:00Z");
    await db.insert(schema.topics).values([
      { title: "핫팩 고르는 법", keyword: "핫팩", source: "season", createdAt: new Date("2026-12-01T00:00:00Z") },
      { title: "핫팩 고르는 법", keyword: " 핫팩", source: "season", createdAt: at },
    ]);
    const rows = await listTopicKeywords(db);
    const hot = rows.find((r) => r.keyword === "핫팩")!;
    expect(hot).toMatchObject({ kind: "season", month: 12, categoryName: "반려동물", enabled: true });
    expect(hot.lastSuggestedAt?.toISOString()).toBe(at.toISOString());
    expect(rows.find((r) => r.keyword === "세탁망")).toMatchObject({ kind: "evergreen", month: null, categoryName: null, lastSuggestedAt: null });
  });
});
