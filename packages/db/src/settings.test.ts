import { PGlite } from "@electric-sql/pglite";
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import * as dbIndex from "./index";
import * as schema from "./schema";
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  SettingsValidationError,
  UPLOAD_AUTOMATION_KEYS,
  getAutomation,
  getSettings,
  isSampleTurn,
  nextSampleSeq,
  setAllAutoUpload,
  setAutomation,
  updateSettings,
  uploadAutomationState,
  type Settings,
} from "./settings";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

async function settingsRowCount(db: TestDb) {
  const [row] = await db.select({ n: count() }).from(schema.settings);
  return row?.n ?? 0;
}

describe("settings constants", () => {
  it("defaults to 3 posts per day, 20 Coupang calls per hour and a 30,000 KRW LLM budget", () => {
    expect(DEFAULT_SETTINGS).toEqual({ dailyPublishLimit: 3, coupangHourlyLimit: 20, llmMonthlyBudgetKrw: 30000, topicAutoApproveDaily: 0, topicAutoApproveMinScorePct: 70 });
  });

  it("caps the Coupang hourly limit at 30 and the daily publish limit at 10", () => {
    expect(SETTINGS_LIMITS).toEqual({
      dailyPublishLimit: { min: 1, max: 10 },
      coupangHourlyLimit: { min: 1, max: 30 },
      llmMonthlyBudgetKrw: { min: 0, max: 10_000_000 },
      topicAutoApproveDaily: { min: 0, max: 3 },
      topicAutoApproveMinScorePct: { min: 50, max: 100 },
    });
  });

  it("is exported from the package index", () => {
    expect(dbIndex.getSettings).toBe(getSettings);
    expect(dbIndex.updateSettings).toBe(updateSettings);
    expect(dbIndex.DEFAULT_SETTINGS).toBe(DEFAULT_SETTINGS);
    expect(dbIndex.SettingsValidationError).toBe(SettingsValidationError);
  });
});

describe("getSettings", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("returns the defaults when there is no row, without inserting one", async () => {
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
    expect(await settingsRowCount(db)).toBe(0);
  });

  it("returns the stored row", async () => {
    await db.insert(schema.settings).values({ id: 1, dailyPublishLimit: 5, coupangHourlyLimit: 12, llmMonthlyBudgetKrw: 1000 });
    expect(await getSettings(db)).toEqual({ dailyPublishLimit: 5, coupangHourlyLimit: 12, llmMonthlyBudgetKrw: 1000, topicAutoApproveDaily: 0, topicAutoApproveMinScorePct: 70 });
  });

  it("returns exactly the setting fields", async () => {
    await db.insert(schema.settings).values({ id: 1 });
    expect(Object.keys(await getSettings(db)).sort()).toEqual(
      ["coupangHourlyLimit", "dailyPublishLimit", "llmMonthlyBudgetKrw", "topicAutoApproveDaily", "topicAutoApproveMinScorePct"],
    );
  });
});

describe("updateSettings", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("creates row id 1 from a partial patch, keeping defaults for the other fields", async () => {
    const result = await updateSettings(db, { dailyPublishLimit: 5 });
    expect(result).toEqual({ ...DEFAULT_SETTINGS, dailyPublishLimit: 5 });
    const rows = await db.select().from(schema.settings);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 1, dailyPublishLimit: 5, coupangHourlyLimit: 20, llmMonthlyBudgetKrw: 30000 });
  });

  it("updates the existing row instead of adding another", async () => {
    await updateSettings(db, { dailyPublishLimit: 5 });
    const result = await updateSettings(db, { coupangHourlyLimit: 10 });
    expect(result).toEqual({ dailyPublishLimit: 5, coupangHourlyLimit: 10, llmMonthlyBudgetKrw: 30000, topicAutoApproveDaily: 0, topicAutoApproveMinScorePct: 70 });
    expect(await settingsRowCount(db)).toBe(1);
    expect(await getSettings(db)).toEqual(result);
  });

  it("accepts the range boundaries", async () => {
    const low = { dailyPublishLimit: 1, coupangHourlyLimit: 1, llmMonthlyBudgetKrw: 0, topicAutoApproveDaily: 0, topicAutoApproveMinScorePct: 50 };
    expect(await updateSettings(db, low)).toEqual(low);
    const high = { dailyPublishLimit: 10, coupangHourlyLimit: 30, llmMonthlyBudgetKrw: 10_000_000, topicAutoApproveDaily: 3, topicAutoApproveMinScorePct: 100 };
    expect(await updateSettings(db, high)).toEqual(high);
  });

  it("with an empty patch returns the current settings", async () => {
    expect(await updateSettings(db, {})).toEqual(DEFAULT_SETTINGS);
  });

  const invalid: [keyof Settings, number][] = [
    ["coupangHourlyLimit", 31],
    ["coupangHourlyLimit", 0],
    ["dailyPublishLimit", 0],
    ["dailyPublishLimit", 11],
    ["dailyPublishLimit", 2.5],
    ["dailyPublishLimit", Number.NaN],
    ["llmMonthlyBudgetKrw", -1],
    ["llmMonthlyBudgetKrw", 10_000_001],
    ["llmMonthlyBudgetKrw", 100.5],
    ["topicAutoApproveDaily", -1],
    ["topicAutoApproveDaily", 4],
    ["topicAutoApproveDaily", 1.5],
    ["topicAutoApproveMinScorePct", 49],
    ["topicAutoApproveMinScorePct", 101],
  ];

  for (const [field, value] of invalid) {
    it(`rejects ${field} = ${value} with SettingsValidationError and writes nothing`, async () => {
      await updateSettings(db, { dailyPublishLimit: 4 });
      const before = await getSettings(db);
      const err = await updateSettings(db, { [field]: value }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SettingsValidationError);
      expect(err).toBeInstanceOf(Error);
      expect((err as SettingsValidationError).field).toBe(field);
      expect(await getSettings(db)).toEqual(before);
    });
  }

  it("writes nothing when one field of a multi-field patch is invalid", async () => {
    const err = await updateSettings(db, { dailyPublishLimit: 5, coupangHourlyLimit: 31 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettingsValidationError);
    expect((err as SettingsValidationError).field).toBe("coupangHourlyLimit");
    expect(await settingsRowCount(db)).toBe(0);
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
  });

  it("rejects a non-number value", async () => {
    const err = await updateSettings(db, { dailyPublishLimit: "5" as unknown as number }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SettingsValidationError);
    expect((err as SettingsValidationError).field).toBe("dailyPublishLimit");
  });
});

describe("automation switches (step 12d)", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("are both off until an operator turns them on", async () => {
    expect(await getAutomation(db)).toEqual({ draftAutoApprove: false, videoAutoCreate: false, youtubeAutoUpload: false, threadsAutoUpload: false, instagramAutoUpload: false });
  });

  it("has a YouTube auto-upload switch of its own (step 13-1d)", async () => {
    expect(await setAutomation(db, { youtubeAutoUpload: true })).toEqual({ draftAutoApprove: false, videoAutoCreate: false, youtubeAutoUpload: true, threadsAutoUpload: false, instagramAutoUpload: false });
  });

  it("has a Threads auto-upload switch of its own (step 13-2)", async () => {
    expect(await setAutomation(db, { threadsAutoUpload: true })).toMatchObject({ youtubeAutoUpload: false, threadsAutoUpload: true });
    expect(await setAutomation(db, { instagramAutoUpload: true })).toMatchObject({ threadsAutoUpload: true, instagramAutoUpload: true });
  });

  it("turn on and off independently without touching the limits", async () => {
    await updateSettings(db, { dailyPublishLimit: 5 });
    expect(await setAutomation(db, { draftAutoApprove: true })).toMatchObject({ draftAutoApprove: true, videoAutoCreate: false });
    expect(await setAutomation(db, { videoAutoCreate: true })).toMatchObject({ draftAutoApprove: true, videoAutoCreate: true });
    expect(await setAutomation(db, { draftAutoApprove: false })).toMatchObject({ draftAutoApprove: false, videoAutoCreate: true });
    expect((await getSettings(db)).dailyPublishLimit).toBe(5);
  });

  it("the all-platforms switch (13-5) turns the three upload switches together and reports some/all/none", async () => {
    expect(uploadAutomationState(await getAutomation(db))).toBe("off");
    await setAutomation(db, { threadsAutoUpload: true });
    expect(uploadAutomationState(await getAutomation(db))).toBe("some");
    const on = await setAllAutoUpload(db, true);
    expect(on).toMatchObject({ youtubeAutoUpload: true, threadsAutoUpload: true, instagramAutoUpload: true, draftAutoApprove: false, videoAutoCreate: false });
    expect(uploadAutomationState(on)).toBe("all");
    expect(UPLOAD_AUTOMATION_KEYS).toEqual(["youtubeAutoUpload", "threadsAutoUpload", "instagramAutoUpload"]);
    const off = await setAllAutoUpload(db, false);
    expect(uploadAutomationState(off)).toBe("off");
  });

  it("accept booleans only", async () => {
    await expect(setAutomation(db, { draftAutoApprove: "yes" as unknown as boolean })).rejects.toThrow();
    expect(await getAutomation(db)).toEqual({ draftAutoApprove: false, videoAutoCreate: false, youtubeAutoUpload: false, threadsAutoUpload: false, instagramAutoUpload: false });
  });
});

describe("1-in-5 sample counter (step 15)", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("counts drafts and videos separately, persistently, and makes every 5th a sample", async () => {
    const drafts: number[] = [];
    for (let i = 0; i < 6; i++) drafts.push(await nextSampleSeq(db, "draft"));
    expect(drafts).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await nextSampleSeq(db, "video")).toBe(1);
    expect(drafts.map(isSampleTurn)).toEqual([false, false, false, false, true, false]);
    expect(isSampleTurn(10)).toBe(true);
  });
});
