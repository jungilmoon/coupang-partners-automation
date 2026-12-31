// Operator-editable limits stored in the single `settings` row (step 5).
import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Settings = {
  dailyPublishLimit: number;
  coupangHourlyLimit: number;
  llmMonthlyBudgetKrw: number;
  /** Topics the 08:00 job may approve per KST day; 0 = off (step 9-9). */
  topicAutoApproveDaily: number;
  /** Minimum topic score, in percent, for auto-approval. */
  topicAutoApproveMinScorePct: number;
};

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  dailyPublishLimit: 3,
  coupangHourlyLimit: 20,
  llmMonthlyBudgetKrw: 30_000,
  topicAutoApproveDaily: 0,
  topicAutoApproveMinScorePct: 70,
});

/** Coupang hourly calls can never exceed 30 (policy); no bulk publishing beyond 10 a day. */
export const SETTINGS_LIMITS = Object.freeze({
  dailyPublishLimit: Object.freeze({ min: 1, max: 10 }),
  coupangHourlyLimit: Object.freeze({ min: 1, max: 30 }),
  llmMonthlyBudgetKrw: Object.freeze({ min: 0, max: 10_000_000 }),
  topicAutoApproveDaily: Object.freeze({ min: 0, max: 3 }),
  topicAutoApproveMinScorePct: Object.freeze({ min: 50, max: 100 }),
});

const FIELD_LABELS: Record<keyof Settings, string> = {
  dailyPublishLimit: "하루 발행 상한",
  coupangHourlyLimit: "쿠팡 시간당 호출 상한",
  llmMonthlyBudgetKrw: "LLM 월 예산",
  topicAutoApproveDaily: "하루 자동 승인 주제 수",
  topicAutoApproveMinScorePct: "자동 승인 최소 점수",
};

export class SettingsValidationError extends Error {
  constructor(readonly field: keyof Settings) {
    const { min, max } = SETTINGS_LIMITS[field];
    super(`${FIELD_LABELS[field]}은 ${min.toLocaleString("ko-KR")}~${max.toLocaleString("ko-KR")} 사이의 정수여야 합니다.`);
    this.name = "SettingsValidationError";
  }
}

export async function getSettings<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>): Promise<Settings> {
  const [row] = await (db as unknown as AnyDb).select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    dailyPublishLimit: row.dailyPublishLimit,
    coupangHourlyLimit: row.coupangHourlyLimit,
    llmMonthlyBudgetKrw: row.llmMonthlyBudgetKrw,
    topicAutoApproveDaily: row.topicAutoApproveDaily,
    topicAutoApproveMinScorePct: row.topicAutoApproveMinScorePct,
  };
}

export async function updateSettings<T extends PgQueryResultHKT>(
  db: PgDatabase<T, typeof schema>,
  patch: Partial<Settings>,
): Promise<Settings> {
  const fields = Object.keys(SETTINGS_LIMITS) as (keyof Settings)[];
  const values: Partial<Settings> = {};
  for (const field of fields) {
    if (!(field in patch)) continue;
    const value = patch[field];
    const { min, max } = SETTINGS_LIMITS[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      throw new SettingsValidationError(field);
    }
    values[field] = value;
  }
  if (Object.keys(values).length > 0) {
    await (db as unknown as AnyDb)
      .insert(schema.settings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: schema.settings.id, set: values });
  }
  return getSettings(db);
}

// --- Step 12d: automation switches (on/off, separate from the numeric limits) ---

export type Automation = {
  /** The worker approves review-queue drafts that pass every check (approveDraft). */
  draftAutoApprove: boolean;
  /** Publishing a post makes its video: script → voice → render → QA. */
  videoAutoCreate: boolean;
  /** Step 13-1d: a QA-passed video goes to YouTube, public. */
  youtubeAutoUpload: boolean;
  /** Step 13-2: a QA-passed video goes to Threads (with the link reply). */
  threadsAutoUpload: boolean;
  instagramAutoUpload: boolean;
};

export async function getAutomation<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>): Promise<Automation> {
  const [row] = await (db as unknown as AnyDb).select().from(schema.settings).where(eq(schema.settings.id, 1));
  return {
    draftAutoApprove: row?.draftAutoApprove ?? false,
    videoAutoCreate: row?.videoAutoCreate ?? false,
    youtubeAutoUpload: row?.youtubeAutoUpload ?? false,
    threadsAutoUpload: row?.threadsAutoUpload ?? false,
    instagramAutoUpload: row?.instagramAutoUpload ?? false,
  };
}

export async function setAutomation<T extends PgQueryResultHKT>(
  db: PgDatabase<T, typeof schema>,
  patch: Partial<Automation>,
): Promise<Automation> {
  const values: Partial<Automation> = {};
  for (const key of ["draftAutoApprove", "videoAutoCreate", "youtubeAutoUpload", "threadsAutoUpload", "instagramAutoUpload"] as const) {
    if (!(key in patch)) continue;
    if (typeof patch[key] !== "boolean") throw new Error(`${key} must be true or false`);
    values[key] = patch[key];
  }
  if (Object.keys(values).length > 0) {
    await (db as unknown as AnyDb)
      .insert(schema.settings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: schema.settings.id, set: values });
  }
  return getAutomation(db);
}

/** Step 13-5: the per-platform auto-upload switches the "전체 자동 업로드" button turns together. */
export const UPLOAD_AUTOMATION_KEYS = ["youtubeAutoUpload", "threadsAutoUpload", "instagramAutoUpload"] as const;

/** "all" when every platform uploads by itself, "off" when none does, "some" in between. */
export function uploadAutomationState(a: Automation): "all" | "some" | "off" {
  const on = UPLOAD_AUTOMATION_KEYS.filter((k) => a[k]).length;
  return on === UPLOAD_AUTOMATION_KEYS.length ? "all" : on === 0 ? "off" : "some";
}

/** Turns all the platform auto-upload switches on or off at once (no setting of its own). */
export async function setAllAutoUpload<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>, on: boolean): Promise<Automation> {
  return setAutomation(db, Object.fromEntries(UPLOAD_AUTOMATION_KEYS.map((k) => [k, on])) as Partial<Automation>);
}

// --- Ad-style videos: the look new videos are made with ---

const VIDEO_STYLE_VALUES = ["ad_a", "ad_b", "classic"] as const;
export type VideoStyleSetting = (typeof VIDEO_STYLE_VALUES)[number];
const DEFAULT_VIDEO_STYLE: VideoStyleSetting = "ad_a";

export async function getVideoStyleSetting<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>): Promise<VideoStyleSetting> {
  const [row] = await (db as unknown as AnyDb).select({ s: schema.settings.videoStyle }).from(schema.settings).where(eq(schema.settings.id, 1));
  // The old look is no longer made (operator decision 2026-12-31), whatever was saved before.
  return row?.s === "ad_b" ? "ad_b" : DEFAULT_VIDEO_STYLE;
}

export async function setVideoStyleSetting<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>, style: VideoStyleSetting): Promise<void> {
  if (!VIDEO_STYLE_VALUES.includes(style)) throw new Error("unknown video style");
  await (db as unknown as AnyDb)
    .insert(schema.settings)
    .values({ id: 1, videoStyle: style })
    .onConflictDoUpdate({ target: schema.settings.id, set: { videoStyle: style } });
}
