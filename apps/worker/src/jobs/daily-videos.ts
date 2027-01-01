// Every post published today gets its video today (2027-01-01 operator decision). publish-scheduled writes
// the posts down (video_tasks) and calls this every 30 minutes: each video that has stopped is taken up again
// at the step it stopped at, until it is made, checked and uploaded. Posts from before the switch was turned
// on are never in the list, so they cannot hold up today's. Nothing starts while the video queue is busy, so
// no step is ever queued twice.
import { AD_BACKUP_MODEL, QaStateSchema, RENDER_STALE_MS, VideoScriptSchema, claimDailyNotice, countVideosUploadedOfDay, listHeldVideos, listOpenVideoTasks, listVideoTasksForReport, releaseHeldVideo, updateVideoTask, type VideoTask } from "@repo/content";
import { getAutomation, getSettings, schema, type SocialPlatform } from "@repo/db";
import { eq, inArray } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { autoUploadAfterQa } from "./auto-upload";
import { automationBudgetPaused } from "./budget-guard";
import { kstDate, videoLabel } from "./shared";
import type { JobDeps } from "./types";
import { RENDER_WAITING } from "./video-render";

type Video = typeof schema.videos.$inferSelect;
export type VideoStep = "script" | "voice" | "render" | "qa" | "upload";

/** KST hours: from here on fallbacks are used instead of waiting, scenes are no longer waited for, and the report goes out. */
export const EVENING_HOUR = 19;
export const NIGHT_HOUR = 21;
const REPORT_MINUTE = 22 * 60 + 30;
/** So many refused scripts: the ready-made one is used. */
const REJECTS_MAX = 4;
/** An unfinished video is carried over for two more days. */
const CARRY_DAYS = 2;
const UPLOAD_TRIES = 3;
const MINUTE = 60_000;
/** The render callback queues the QA at once; after this long it has been lost. */
const QA_LOST_MS = 10 * MINUTE;
const UPLOADS = ["youtube", "threads", "instagram"] as const;
const PLATFORM_NAMES: Record<(typeof UPLOADS)[number], string> = { youtube: "유튜브", threads: "스레드", instagram: "인스타그램" };
const STEP_NAMES: Record<VideoStep, string> = { script: "대본", voice: "음성", render: "화면 제작", qa: "자동 검사", upload: "업로드" };

const kstMinutes = (d: Date) => ((d.getTime() / MINUTE + 9 * 60) % (24 * 60) + 24 * 60) % (24 * 60);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const qaOf = (v: Video) => QaStateSchema.safeParse(v.qaJson ?? {}).data?.report ?? null;
/** The video of this task exists as an MP4. */
const isMade = (v: Video | undefined) => Boolean(v?.videoUrl) && v!.status !== "script" && v!.status !== "failed";

/** What a video needs next; null = something is already on its way. */
export function nextVideoStep(video: Video | undefined, { now, night }: { now: Date; night: boolean }): VideoStep | "done" | null {
  if (!video || video.status === "failed" || !VideoScriptSchema.safeParse(video.scriptJson).success) return "script";
  if (video.status === "rendering") return now.getTime() - video.updatedAt.getTime() < RENDER_STALE_MS ? null : "render";
  if (video.status === "script") {
    if (!video.voiceJson || !video.voiceUrl) return "voice";
    return video.error?.includes(RENDER_WAITING) && !night ? null : "render";
  }
  const report = qaOf(video);
  // The one automatic re-render after a render problem did not get through: the old report is not the last word.
  if (video.error && report?.technicalFailure) return video.error.includes(RENDER_WAITING) && !night ? null : "render";
  // Uploaded by a person before any QA: theirs to judge.
  if (!report && video.status === "distributed") return "done";
  if (!report) return now.getTime() - (video.renderedAt ?? video.updatedAt).getTime() < QA_LOST_MS ? null : "qa";
  return report.verdict === "pass" ? "upload" : "done";
}

/** null when the switch is off or there is no queue; otherwise how many steps were started. */
export async function runDailyVideos(deps: JobDeps): Promise<number | null> {
  const { db, enqueueVideo } = deps;
  const automation = await getAutomation(db);
  if (!automation.videoAutoCreate || !enqueueVideo) return null;
  const now = deps.now();
  try {
    await releaseNextHeld(deps, automation, now);
    return await takeNextSteps(deps, enqueueVideo, automation, now);
  } finally {
    await reportDay(deps, now);
  }
}

async function takeNextSteps(deps: JobDeps, enqueueVideo: NonNullable<JobDeps["enqueueVideo"]>, automation: Awaited<ReturnType<typeof getAutomation>>, now: Date): Promise<number> {
  const { db } = deps;
  const tasks = await listOpenVideoTasks(db);
  if (tasks.length === 0) return 0;
  // Steps queue each other: while any is running or waiting its turn, nothing has stopped.
  if (deps.videoQueueBusy && (await deps.videoQueueBusy())) return 0;

  const today = kstDate(now);
  const minutes = kstMinutes(now);
  const ids = tasks.map((t) => t.postId);
  const videos = new Map((await db.select().from(schema.videos).where(inArray(schema.videos.postId, ids))).map((v) => [v.postId, v]));
  const posts = new Map((await db.select({ id: schema.posts.id, status: schema.posts.status }).from(schema.posts).where(inArray(schema.posts.id, ids))).map((p) => [p.id, p.status]));
  // Near a cap everything waits, but not past the evening: each API's own cap still holds.
  const paused = await automationBudgetPaused(deps);
  const freshOpen = tasks.some((t) => t.fresh && !isMade(videos.get(t.postId)) && t.tries < 3 && posts.get(t.postId) === "published");
  const on = { youtube: automation.youtubeAutoUpload, threads: automation.threadsAutoUpload, instagram: automation.instagramAutoUpload };

  let started = 0;
  // One post's trouble must not hold up the others.
  for (const task of tasks) {
    try {
      if (await takeNextStep(task)) started++;
    } catch (e) {
      console.warn(`[daily-videos] post ${task.postId}: ${sanitizeError(e)}`);
    }
  }
  return started;

  async function takeNextStep(task: VideoTask): Promise<boolean> {
    const close = (error: string | null) => updateVideoTask(db, task.postId, { doneAt: now, error });
    const age = daysBetween(task.day, today);
    const late = (hour: number) => age > 0 || minutes >= hour * 60;
    const status = posts.get(task.postId);
    if (!status || status === "unpublished") {
      await close("글을 내려서 멈췄습니다.");
      return false;
    }
    if (age > CARRY_DAYS) {
      await close(`${STEP_NAMES[(task.step as VideoStep | null) ?? "script"]} 단계에서 사흘 동안 끝내지 못했습니다.`);
      return false;
    }
    // Back in review (a price change): goes on once it is published again.
    if (status !== "published") return false;
    if (paused && !late(EVENING_HOUR)) return false;
    if (!task.fresh && freshOpen && !late(EVENING_HOUR)) return false;

    const video = videos.get(task.postId);
    let step = nextVideoStep(video, { now, night: late(NIGHT_HOUR) });
    if (step === null) return false;
    if (step === "upload" && (await missingUploads(db, video!.id, on)).length === 0) step = "done";
    if (step === "done") {
      await close(video && video.status !== "distributed" && qaOf(video)?.verdict !== "pass" ? "자동 검사를 통과하지 못해 올리지 않았습니다." : null);
      return false;
    }
    const again = task.step === step;
    if (again && task.nextTryAt && task.nextTryAt > now) return false;
    const tries = again ? task.tries + 1 : 1;
    if (step === "upload") {
      if (tries > UPLOAD_TRIES) {
        await close("자동 업로드를 하지 못했습니다. 채널 연결을 확인하세요.");
        return false;
      }
      const result = await autoUploadAfterQa({ db, now: deps.now, enqueueVideo, notify: deps.notify, siteHost: deps.siteHost ?? "cashpick.kr" }, { videoId: video!.id, verdict: "pass", retried: false, pastBudget: late(EVENING_HOUR) });
      // Held back by a cap: that is not a try.
      if (Object.values(result).includes("budget-paused")) return false;
    } else if (step === "script") {
      const backup = late(EVENING_HOUR) || task.rejects >= REJECTS_MAX;
      await enqueueVideo("generate-video-script", { postId: task.postId, ...(backup ? { backup: true as const } : { daily: true as const }) });
    } else if (step === "render") {
      await enqueueVideo("render-video", { videoId: video!.id, ...(late(NIGHT_HOUR) ? { settle: true as const } : {}) });
    } else {
      await enqueueVideo(step === "voice" ? "generate-video-voice" : "qa-video", { videoId: video!.id });
    }
    // The script is tried at every run; the others less and less often (a render costs one of ten a day).
    const wait = step === "script" ? 30 : Math.min(240, 30 * 2 ** (tries - 1));
    await updateVideoTask(db, task.postId, { step, tries, nextTryAt: new Date(now.getTime() + (wait - 5) * MINUTE) });
    if (tries === 3 && step !== "upload") {
      await deps.notify?.("영상 제작이 늦어지고 있습니다", `${await videoLabel(db, { postId: task.postId })}: ${STEP_NAMES[step]} 단계가 거듭 멈췄습니다${video?.error ? `(${video.error})` : ""}. 저절로 계속 다시 시도하니 따로 하실 일은 없습니다.`).catch(() => undefined);
    }
    return true;
  }
}

/**
 * The finished videos that wait (2027-01-01 operator decision): one a day, only on a day on which
 * the daily number of videos (three) went public and nothing is left to do. Otherwise it waits for the next such day.
 */
async function releaseNextHeld({ db, videoQueueBusy }: JobDeps, automation: Awaited<ReturnType<typeof getAutomation>>, now: Date): Promise<void> {
  const connected = new Set((await db.select({ platform: schema.socialAccounts.platform }).from(schema.socialAccounts)).map((a) => a.platform));
  const on = { youtube: automation.youtubeAutoUpload, threads: automation.threadsAutoUpload, instagram: automation.instagramAutoUpload };
  if (!UPLOADS.some((p) => on[p] && connected.has(p))) return;
  if ((await listOpenVideoTasks(db)).length > 0) return;
  // Yesterday's late videos may go public in the small hours: today's own, published at 10:00, still come first.
  if (kstMinutes(now) < 10 * 60) return;
  if ((await countVideosUploadedOfDay(db, now)) < (await getSettings(db)).dailyPublishLimit) return;
  // Released now = uploaded now: a busy queue could push it past midnight, next to tomorrow's.
  if (videoQueueBusy && (await videoQueueBusy())) return;
  for (const { video, postStatus } of await listHeldVideos(db)) {
    if (postStatus !== "published" || nextVideoStep(video, { now, night: false }) !== "upload") continue;
    const missing = await missingUploads(db, video.id, on);
    // Uploaded by hand in the meantime: it leaves the line without using up the day.
    if (missing.length === 0) await updateVideoTask(db, video.postId, { held: false, doneAt: now });
    else if (missing.some((p) => connected.has(p as (typeof UPLOADS)[number]))) {
      if (await claimDailyNotice(db, { now, key: "held-video" })) await releaseHeldVideo(db, { postId: video.postId, now });
      return;
    }
  }
}

/** Platforms that are switched on and have never been tried for this video. A failed or deleted post is left to a person: trying again could post it twice. */
async function missingUploads(db: JobDeps["db"], videoId: number, on: Record<(typeof UPLOADS)[number], boolean>): Promise<SocialPlatform[]> {
  const rows = await db.select({ platform: schema.socialPosts.platform }).from(schema.socialPosts).where(eq(schema.socialPosts.videoId, videoId));
  return UPLOADS.filter((p) => on[p] && !rows.some((r) => r.platform === p));
}

/** One Telegram message a night: how many of today's videos are done, and everything a person may want to look at. */
async function reportDay(deps: JobDeps, now: Date): Promise<void> {
  const { db } = deps;
  if (!deps.notify || kstMinutes(now) < REPORT_MINUTE) return;
  const rows = await listVideoTasksForReport(db, now);
  if (rows.length === 0 || !(await claimDailyNotice(db, { now, key: "video-report" }))) return;
  const ids = rows.map((r) => r.task.postId);
  const videos = new Map((await db.select().from(schema.videos).where(inArray(schema.videos.postId, ids))).map((v) => [v.postId, v]));
  const videoIds = [...videos.values()].map((v) => v.id);
  const uploads = videoIds.length ? await db.select({ videoId: schema.socialPosts.videoId, platform: schema.socialPosts.platform, status: schema.socialPosts.status }).from(schema.socialPosts).where(inArray(schema.socialPosts.videoId, videoIds)) : [];
  const lines = rows.map(({ task, title }) => reportLine(task, title, videos.get(task.postId), uploads));
  const made = rows.filter((r) => isMade(videos.get(r.task.postId))).length;
  await deps.notify(`오늘의 영상: ${rows.length}편 중 ${made}편 완성`, lines.join("\n")).catch(() => undefined);
}

function reportLine(task: VideoTask, title: string, video: Video | undefined, uploads: { videoId: number; platform: string; status: string }[]): string {
  const short = [...title].slice(0, 24).join("");
  const name = video ? `${video.id}번 ${short}(${video.code})` : short;
  if (!isMade(video)) return `❌ ${name}: ${task.error ?? video?.error ?? `${STEP_NAMES[(task.step as VideoStep | null) ?? "script"]} 단계에서 기다리는 중`}${task.doneAt ? "" : " (내일 이어서 만듭니다)"}`;
  const notes: string[] = [];
  const mine = uploads.filter((u) => u.videoId === video!.id);
  const up = UPLOADS.filter((p) => mine.some((u) => u.platform === p && u.status === "published")).map((p) => PLATFORM_NAMES[p]);
  const failed = UPLOADS.filter((p) => mine.some((u) => u.platform === p && u.status === "failed") && !up.includes(PLATFORM_NAMES[p])).map((p) => PLATFORM_NAMES[p]);
  notes.push(up.length ? `${up.join("·")} 올림` : "아직 올리지 않음");
  if (failed.length) notes.push(`${failed.join("·")} 업로드 실패`);
  if (task.error) notes.push(task.error);
  if (video!.llmModel === AD_BACKUP_MODEL) notes.push("예비 대본 사용");
  if (task.note) notes.push(task.note);
  const voice = qaOf(video!)?.items.find((i) => i.key === "voice");
  if (voice?.scenes.length) notes.push("상품 이름이 잘 안 들림(확인 권장)");
  return `✅ ${name}: ${notes.join(", ")}`;
}
