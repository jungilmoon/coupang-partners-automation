// Step 15: what the automatic pipeline needs around its switches — the human decisions behind the
// agreement rate, and a budget guard that pauses automatic steps when today's usage nears a cap.
// Manual buttons are not paused: each API's own daily cap still applies to them.
import { schema } from "@repo/db";
import { and, count, eq, gte, sql } from "drizzle-orm";
import type { ContentDb } from "./db";
import { recordDecision, type Verdict } from "./decisions";
import { kstDayStart } from "./references";
import { loadDraftForReview } from "./review";
import { kstMonthStart, TTS_DAILY_CALL_LIMIT, TTS_MONTHLY_CALL_LIMIT, TTS_PROVIDER } from "./videos";

export { agreementRate, recordDecision, type DecisionKind, type Verdict } from "./decisions";

/**
 * A person decided on a draft: approved it (pass) or sent it back — regenerate, unpublish, hold
 * (fail). The machine's verdict is the five checks at that moment. Clears a sample hold.
 */
export async function recordDraftDecision(db: ContentDb, args: { postId: number; human: Verdict; now: Date }): Promise<boolean> {
  return bestEffort("draft", () => recordDraftDecisionInner(db, args));
}

/** The agreement record is a side note: a failure there must never fail the admin's action. */
async function bestEffort(what: string, f: () => Promise<boolean>): Promise<boolean> {
  try {
    return await f();
  } catch (e) {
    // The error class only: DB messages can carry query parameters.
    console.warn(`[automation] ${what} decision not recorded (${e instanceof Error ? e.name : "unknown"})`);
    return false;
  }
}

async function recordDraftDecisionInner(db: ContentDb, { postId, human, now }: { postId: number; human: Verdict; now: Date }): Promise<boolean> {
  const view = await loadDraftForReview(db, postId, { now });
  if (!view) return false;
  await recordDecision(db, { kind: "draft", targetId: postId, autoVerdict: view.canApprove ? "pass" : "fail", humanVerdict: human, now });
  return true;
}

/**
 * A person decided on a video: uploaded it by hand (pass) or re-rendered / rewrote the script after
 * QA (fail). The machine's verdict is the stored QA verdict ("incomplete" counts as fail); without a
 * QA report there is nothing to compare.
 */
export async function recordVideoDecision(db: ContentDb, args: { videoId: number; human: Verdict; now: Date }): Promise<boolean> {
  return bestEffort("video", () => recordVideoDecisionInner(db, args));
}

async function recordVideoDecisionInner(db: ContentDb, { videoId, human, now }: { videoId: number; human: Verdict; now: Date }): Promise<boolean> {
  const v = schema.videos;
  const [row] = await db
    .select({ verdict: sql<string | null>`${v.qaJson}->'report'->>'verdict'` })
    .from(v)
    .where(eq(v.id, videoId));
  if (!row) return false;
  if (!row.verdict) return false;
  await recordDecision(db, { kind: "video", targetId: videoId, autoVerdict: row.verdict === "pass" ? "pass" : "fail", humanVerdict: human, now });
  return true;
}

/** The same for the post's video (the script button works per post). */
export async function recordVideoDecisionForPost(db: ContentDb, { postId, human, now }: { postId: number; human: Verdict; now: Date }): Promise<boolean> {
  const [row] = await db.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.postId, postId));
  return row ? recordVideoDecision(db, { videoId: row.id, human, now }) : false;
}

/**
 * The daily caps the automatic pipeline leans on. The numbers mirror the constants where each cap
 * is enforced (@repo/video and the worker check they stay equal in their tests).
 */
export const AUTOMATION_CAPS = Object.freeze([
  { key: "tts-day", label: "Google TTS(오늘)", provider: TTS_PROVIDER, endpoint: null, limit: TTS_DAILY_CALL_LIMIT, period: "day" },
  { key: "tts-month", label: "Google TTS(이번 달)", provider: TTS_PROVIDER, endpoint: null, limit: TTS_MONTHLY_CALL_LIMIT, period: "month" },
  { key: "render", label: "GitHub 렌더링", provider: "github-actions", endpoint: "render", limit: 10, period: "day" },
  { key: "backdrops", label: "AI 배경(Cloudflare)", provider: "cf-ai", endpoint: "flux-1-schnell", limit: 60, period: "day" },
  { key: "pixabay-search", label: "자료 영상 검색(Pixabay)", provider: "pixabay", endpoint: "video-search", limit: 200, period: "day" },
  { key: "photo-search", label: "자료 사진 검색(Pixabay)", provider: "pixabay", endpoint: "photo-search", limit: 200, period: "day" },
  { key: "footage-search", label: "자료 영상 검색(Coverr)", provider: "coverr", endpoint: "video-search", limit: 150, period: "day" },
  { key: "footage-check", label: "장면 화면 확인(Cloudflare)", provider: "cf-ai", endpoint: "footage-check", limit: 250, period: "day" },
  { key: "scene-pictures", label: "장면 그림(Cloudflare)", provider: "cf-ai", endpoint: "scene-picture", limit: 72, period: "day" },
  { key: "whisper", label: "QA 받아쓰기(Cloudflare)", provider: "cf-ai", endpoint: "whisper", limit: 30, period: "day" },
  { key: "vision", label: "QA 사진 판정(Cloudflare)", provider: "cf-ai", endpoint: "llama-vision", limit: 100, period: "day" },
  { key: "youtube-upload", label: "유튜브 업로드", provider: "youtube-upload", endpoint: "videos.insert", limit: 10, period: "day" },
  { key: "threads-publish", label: "스레드 게시", provider: "threads", endpoint: "publish", limit: 10, period: "day" },
  { key: "instagram-publish", label: "인스타그램 게시", provider: "instagram", endpoint: "publish", limit: 10, period: "day" },
] as const);

/** Automatic steps stop once any cap reaches this share of its limit. */
export const BUDGET_PAUSE_RATIO = 0.8;

export interface BudgetLine {
  key: string;
  label: string;
  used: number;
  limit: number;
  ratio: number;
}

export async function budgetStatus(db: ContentDb, { now }: { now: Date }): Promise<BudgetLine[]> {
  const u = schema.apiUsage;
  const day = kstDayStart(now);
  const month = kstMonthStart(now);
  const lines: BudgetLine[] = [];
  for (const c of AUTOMATION_CAPS) {
    const [row] = await db
      .select({ n: count() })
      .from(u)
      .where(and(eq(u.provider, c.provider), c.endpoint ? eq(u.endpoint, c.endpoint) : undefined, gte(u.calledAt, c.period === "day" ? day : month)));
    const used = Number(row?.n ?? 0);
    lines.push({ key: c.key, label: c.label, used, limit: c.limit, ratio: Math.round((used / c.limit) * 1000) / 1000 });
  }
  return lines;
}

export const automationPaused = (status: BudgetLine[]) => status.some((s) => s.ratio >= BUDGET_PAUSE_RATIO);

/** True the first time it is called on a KST day (the Telegram note about the pause goes out once). */
export const claimBudgetPauseNotice = (db: ContentDb, { now }: { now: Date }) => claimDailyNotice(db, { now, key: "budget-paused" });

/** True the first time a notice of this kind is claimed on a KST day. */
export async function claimDailyNotice(db: ContentDb, { now, key }: { now: Date; key: "budget-paused" | "video-report" | "held-video" }): Promise<boolean> {
  const u = schema.apiUsage;
  const marker = and(eq(u.provider, "automation"), eq(u.endpoint, key), gte(u.calledAt, kstDayStart(now)));
  const [row] = await db.select({ n: count() }).from(u).where(marker);
  if (Number(row?.n ?? 0) > 0) return false;
  await db.insert(u).values({ provider: "automation", endpoint: key, calledAt: now, status: "noted" });
  return true;
}
