// Runs one job and records it in the jobs table (start, finish, status, sanitized error).
import { RateLimitDeferredError } from "@repo/coupang";
import { getAutomation, schema } from "@repo/db";
import {
  isJobName,
  isReferenceJobName,
  isVideoJobName,
  RENDER_WAIT_MS,
  RENDER_WAITS_MAX,
  type JobName,
  type JobPayload,
  type ReferenceJobName,
  type ReferenceJobPayload,
  type VideoJobName,
  type VideoJobPayload,
} from "@repo/jobs";
import { eq } from "drizzle-orm";
import { HANDLERS, type JobDeps, type JobDetail, type JobHandler } from "./jobs";
import { videoLabel } from "./jobs/shared";
import { describeReferenceError } from "@repo/video";
import { runReferenceAnalyze, runReferenceSearch, type ReferenceDeps } from "./jobs/references";
import { runGenerateVideoScript, type VideoDeps } from "./jobs/video-script";
import { describeVoiceError, runGenerateVideoVoice, type VoiceDeps } from "./jobs/video-voice";
import { type FootageWaitError, RENDER_WAITING, describeRenderError, runRenderVideo, type RenderDeps } from "./jobs/video-render";
import { runQaVideo, type QaDeps } from "./jobs/video-qa";
import { automationBudgetPaused } from "./jobs/budget-guard";
import { autoUploadAfterQa } from "./jobs/auto-upload";
import { getVideoForQa } from "@repo/content";
import { runDeleteThreads, runUploadThreads, type ThreadsDeps } from "./jobs/social-threads";
import { runUploadInstagram, type InstagramDeps } from "./jobs/social-instagram";
import { runUpdateYoutube, runUploadYoutube, type YoutubeUploadDeps } from "./jobs/social-youtube";
import { describeInstagramError, describeThreadsError, describeYoutubeError } from "@repo/video";
import { assertJobAllowed, assertReferenceJobAllowed } from "./schedule";
import { sanitizeError } from "./sanitize";

export { sanitizeError };

/** Thrown when Coupang's hourly limit means "come back at retryAt" (not a failure). */
export class JobDeferredError extends Error {
  constructor(readonly retryAt: Date) {
    super(`deferred until ${retryAt.toISOString()} (Coupang hourly limit)`);
    this.name = "JobDeferredError";
  }
}

export async function runJob(
  { name, payload, attempt }: { name: JobName; payload: JobPayload; attempt: number },
  deps: JobDeps,
  handlers: Partial<Record<JobName, JobHandler>> = {},
  { env = process.env }: { env?: Record<string, string | undefined> } = {},
): Promise<JobDetail> {
  if (!isJobName(name)) throw new Error(`Unknown job "${String(name)}"`);
  const handler = handlers[name] ?? HANDLERS[name];
  const { db } = deps;

  const [row] = await db
    .insert(schema.jobs)
    .values({ name, status: "running", trigger: payload.trigger, attempt, startedAt: deps.now() })
    .returning({ id: schema.jobs.id });
  const finish = (values: Partial<typeof schema.jobs.$inferInsert>) =>
    db.update(schema.jobs).set({ finishedAt: new Date(), ...values }).where(eq(schema.jobs.id, row!.id));

  try {
    assertJobAllowed(name, env);
  } catch (e) {
    await finish({ status: "failed", error: sanitizeError(e) });
    throw e;
  }

  try {
    const detail = await handler(deps, payload);
    await finish({ status: "succeeded", detail });
    return detail;
  } catch (e) {
    if (e instanceof RateLimitDeferredError) {
      await finish({ status: "deferred", error: `Coupang hourly limit; retry at ${e.retryAt.toISOString()}` });
      throw new JobDeferredError(e.retryAt);
    }
    await finish({ status: "failed", error: sanitizeError(e) });
    throw e;
  }
}

/** Step 10: runs a reference job (admin-triggered) and records it in the jobs table. */
export async function runReferenceJob(
  { name, payload, attempt }: { name: ReferenceJobName; payload: ReferenceJobPayload; attempt: number },
  deps: ReferenceDeps,
  { env = process.env }: { env?: Record<string, string | undefined> } = {},
): Promise<JobDetail> {
  if (!isReferenceJobName(name)) throw new Error(`Unknown reference job "${String(name)}"`);
  const { db } = deps;
  const [row] = await db
    .insert(schema.jobs)
    .values({ name, status: "running", trigger: payload.trigger, attempt, startedAt: deps.now() })
    .returning({ id: schema.jobs.id });
  const finish = (values: Partial<typeof schema.jobs.$inferInsert>) =>
    db.update(schema.jobs).set({ finishedAt: new Date(), ...values }).where(eq(schema.jobs.id, row!.id));

  try {
    assertReferenceJobAllowed(env);
    const detail =
      name === "reference-search"
        ? await runReferenceSearch(deps, { keyword: payload.keyword! })
        : await runReferenceAnalyze(deps, { referenceId: payload.referenceId! });
    await finish({ status: "succeeded", detail });
    return detail;
  } catch (e) {
    await finish({ status: "failed", error: sanitizeError(describeReferenceError(e)) });
    throw e;
  }
}

/** Korean reason for a failed video job (jobs table and alerts). */
export function describeVideoJobError(name: string, e: unknown): string {
  if (name === "generate-video-voice") return describeVoiceError(e);
  if (name === "render-video") return describeRenderError(e);
  if (name === "upload-youtube" || name === "update-youtube") return describeYoutubeError(e);
  if (name === "upload-threads" || name === "delete-threads") return sanitizeError(describeThreadsError(e));
  if (name === "upload-instagram") return sanitizeError(describeInstagramError(e));
  return sanitizeError(e);
}

/** Step 11: admin-triggered video jobs, recorded in `jobs` like the others. Never retried. */
export async function runVideoJob(
  { name, payload, attempt }: { name: VideoJobName; payload: VideoJobPayload; attempt: number },
  deps: VideoDeps & { voice?: () => Omit<VoiceDeps, "db" | "now">; render?: () => Omit<RenderDeps, "db" | "now">; qa?: () => Omit<QaDeps, "db" | "now">; social?: () => Omit<YoutubeUploadDeps, "db" | "now"> & Pick<ThreadsDeps, "threads" | "presign"> & Partial<Pick<InstagramDeps, "instagram">>; enqueueVideo?: JobDeps["enqueueVideo"]; notify?: JobDeps["notify"]; siteHost?: string },
): Promise<JobDetail> {
  if (!isVideoJobName(name)) throw new Error(`Unknown video job "${String(name)}"`);
  const { db } = deps;
  const [row] = await db
    .insert(schema.jobs)
    .values({ name, status: "running", trigger: payload.trigger, attempt, startedAt: deps.now() })
    .returning({ id: schema.jobs.id });
  const finish = (values: Partial<typeof schema.jobs.$inferInsert>) =>
    db.update(schema.jobs).set({ finishedAt: new Date(), ...values }).where(eq(schema.jobs.id, row!.id));
  try {
    let detail: JobDetail;
    if (name === "generate-video-voice") {
      if (!deps.voice) throw new Error("voice clients are not configured");
      detail = await runGenerateVideoVoice({ db, now: deps.now, ...deps.voice() }, { videoId: payload.videoId! });
    } else if (name === "upload-youtube" || name === "update-youtube") {
      if (!deps.social) throw new Error("social clients are not configured");
      const run = name === "upload-youtube" ? runUploadYoutube : runUpdateYoutube;
      detail = await run({ db, now: deps.now, notify: deps.notify, siteHost: deps.siteHost, revalidate: deps.revalidate, ...deps.social() }, { socialPostId: payload.socialPostId! });
    } else if (name === "upload-threads" || name === "delete-threads") {
      if (!deps.social) throw new Error("social clients are not configured");
      const { key, threads, presign } = deps.social();
      const run = name === "upload-threads" ? runUploadThreads : runDeleteThreads;
      detail = await run({ db, now: deps.now, notify: deps.notify, siteHost: deps.siteHost, key, threads, presign }, { socialPostId: payload.socialPostId! });
    } else if (name === "upload-instagram") {
      if (!deps.social) throw new Error("social clients are not configured");
      const { key, instagram, presign } = deps.social();
      if (!instagram) throw new Error("Instagram client is not configured");
      detail = await runUploadInstagram({ db, now: deps.now, notify: deps.notify, siteHost: deps.siteHost, key, instagram, presign }, { socialPostId: payload.socialPostId! });
    } else if (name === "qa-video") {
      if (!deps.qa) throw new Error("QA clients are not configured");
      detail = await runQaVideo({ db, now: deps.now, ...deps.qa() }, { videoId: payload.videoId! });
    } else if (name === "render-video") {
      if (!deps.render) throw new Error("render clients are not configured");
      // A render that was waiting for a free limit, but the video has been made or changed since: nothing to do.
      const [row] = payload.waits ? await db.select({ error: schema.videos.error, assets: schema.videos.adAssets }).from(schema.videos).where(eq(schema.videos.id, payload.videoId!)) : [];
      const current = row?.error?.includes(RENDER_WAITING) && (row.assets as { waitId?: string } | null)?.waitId === payload.waitId;
      if (payload.waits && !current) detail = { videoId: payload.videoId!, skipped: 1 };
      // An automatic step: near a cap it is put off. That uses up a try, so it never waits forever.
      else if (payload.waits && payload.waits < RENDER_WAITS_MAX && deps.enqueueVideo && (await automationBudgetPaused({ db, now: deps.now, notify: deps.notify }))) {
        await deps.enqueueVideo("render-video", { videoId: payload.videoId!, waits: payload.waits + 1, waitId: payload.waitId! }, { delayMs: RENDER_WAIT_MS });
        detail = { videoId: payload.videoId!, waiting: payload.waits + 1 };
      }
      else {
        // The last try no longer waits: scenes that could not be checked show the product.
        const wait = !payload.settle && Boolean(deps.enqueueVideo) && (payload.waits ?? 0) < RENDER_WAITS_MAX;
        detail = await runRenderVideo({ db, now: deps.now, notify: deps.notify, ...deps.render() }, { videoId: payload.videoId!, freshImages: payload.freshImages, wait, patient: !payload.waits });
      }
    } else {
      detail = await runGenerateVideoScript(deps, { postId: payload.postId!, style: payload.style, backup: payload.backup, daily: payload.daily });
    }
    await finish({ status: "succeeded", detail });
    // Step 13-1d / 13-2: a QA-passed video goes to YouTube / Threads (public) when those switches are on.
    if (name === "qa-video" && typeof detail.videoId === "number") {
      try {
        // The verdict stored with the report (one source of truth with evaluateQa).
        const verdict = (await getVideoForQa(db, detail.videoId))?.qa.report?.verdict ?? "incomplete";
        await autoUploadAfterQa(
          { db, now: deps.now, enqueueVideo: deps.enqueueVideo, notify: deps.notify, siteHost: deps.siteHost ?? "cashpick.kr" },
          { videoId: detail.videoId, verdict, retried: Boolean(detail.retried) },
        );
      } catch (e) {
        console.warn(`[worker] auto-upload check failed for video ${detail.videoId}: ${sanitizeError(e)}`);
        await deps.notify?.("자동 업로드 확인 실패", `${await videoLabel(db, { videoId: detail.videoId })}: ${sanitizeError(e)}`).catch(() => undefined);
      }
    }
    // Step 12d: with the video switch on, each step queues the next (the render callback queues QA).
    const next = name === "generate-video-script" ? "generate-video-voice" : name === "generate-video-voice" ? "render-video" : null;
    if (next && typeof detail.videoId === "number" && deps.enqueueVideo) {
      // A failure here must not turn the finished job into a failed one.
      try {
        // Step 15: the chain waits while a daily cap is near its limit (the operator is told once a day).
        if ((await getAutomation(db)).videoAutoCreate && !(await automationBudgetPaused({ db, now: deps.now, notify: deps.notify }))) {
          await deps.enqueueVideo(next, { videoId: detail.videoId });
        }
      } catch (e) {
        console.warn(`[worker] could not queue ${next} for video ${detail.videoId}: ${sanitizeError(e)}`);
      }
    }
    return detail;
  } catch (e) {
    if (name === "render-video" && (e as { name?: string }).name === "FootageWaitError" && deps.enqueueVideo) {
      const waits = (payload.waits ?? 0) + 1;
      try {
        await deps.enqueueVideo("render-video", { videoId: payload.videoId!, waits, waitId: (e as FootageWaitError).waitId }, { delayMs: RENDER_WAIT_MS });
      } catch (queueError) {
        // No retry is coming, so the video must not say there is one.
        const error = "무료 한도가 찼고 다시 시도할 작업을 예약하지 못했습니다. 나중에 다시 렌더링하세요.";
        await db.update(schema.videos).set({ error }).where(eq(schema.videos.id, payload.videoId!));
        await finish({ status: "failed", error });
        throw queueError;
      }
      await finish({ status: "deferred", error: sanitizeError(describeVideoJobError(name, e)) });
      if (waits === 1) await deps.notify?.("영상 제작 대기", `${await videoLabel(db, { videoId: payload.videoId! })}: ${sanitizeError(e)} 3시간마다 다시 시도합니다. 따로 하실 일은 없습니다.`).catch(() => undefined);
      return { videoId: payload.videoId!, waiting: waits };
    }
    await finish({ status: "failed", error: sanitizeError(describeVideoJobError(name, e)) });
    throw e;
  }
}
