// Worker entry point (step 7): BullMQ queues + KST cron schedules from docs/plan.md "배치 작업".
// Only this process calls Coupang and the LLM. Coupang jobs run one at a time (rate limit is
// enforced per process inside CoupangClient).
import { createAlerter } from "@repo/alerts";
import { hasOpenVideoTask, purgeExpiredYoutubeCache, purgeStaleReferenceMetadata } from "@repo/content";
import { createCoupangClientWithDb } from "@repo/coupang";
import { createDb, getAutomation, getSettings } from "@repo/db";
import {
  JOB_NAMES,
  JOB_OPTIONS,
  JOB_SCHEDULES,
  JOB_TIMEZONE,
  REFERENCE_JOB_LABELS,
  REFERENCE_QUEUE,
  VIDEO_JOB_LABELS,
  VIDEO_QUEUE,
  isReferenceJobName,
  enqueueJob,
  enqueueVideoJob,
  isVideoJobName,
  parseJobPayload,
  parseReferenceJobPayload,
  parseVideoJobPayload,
  queueFor,
  type JobName,
  type ReferenceJobName,
  type VideoJobName,
} from "@repo/jobs";
import { createFootageChooser, createQaClients, createReferenceClients, createRenderClients, createSocialClients, createVoiceClients, describeReferenceError, isReferenceMock } from "@repo/video";
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { loadRootEnv } from "./env";
import { videoLabel } from "./jobs/shared";
import type { JobDeps } from "./jobs";
import { createWorkerLlm } from "./llm";
import { ensureDefaultPrompts } from "./prompts";
import { ensureDefaultTopicKeywords } from "./jobs/topic-suggest";
import { videoScriptMode } from "./jobs/video-script";
import { JobDeferredError, describeVideoJobError, runJob, runReferenceJob, runVideoJob } from "./runner";
import { sanitizeError } from "./sanitize";
import { isMockInProduction, schedulableJobs, shouldAlertFailure } from "./schedule";

loadRootEnv();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set in .env.local");
const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const mock = process.env.COUPANG_MOCK !== "false";

const { db, close: closeDb } = createDb(databaseUrl);
const llm = createWorkerLlm(process.env);
if ((await ensureDefaultPrompts(db)).installed) console.log("[worker] installed guide prompt v1 (DB had none)");
const installedKeywords = await ensureDefaultTopicKeywords(db);
if (installedKeywords > 0) console.log(`[worker] installed ${installedKeywords} default topic keywords`);
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const alerter = createAlerter({ env: process.env, fetch });

/** Tells the web app to drop its public-site cache after a publish or status change. */
async function revalidate(): Promise<void> {
  const secret = process.env.REVALIDATE_SECRET;
  const base = process.env.WEB_INTERNAL_URL || "http://localhost:3000";
  if (!secret) {
    console.warn("[worker] REVALIDATE_SECRET is not set; the site cache will refresh on its own schedule");
    return;
  }
  try {
    const res = await fetch(`${base}/api/revalidate`, { method: "POST", headers: { "x-revalidate-secret": secret } });
    if (!res.ok) console.warn(`[worker] revalidate failed: HTTP ${res.status}`);
  } catch (e) {
    console.warn(`[worker] revalidate failed: ${sanitizeError(e)}`);
  }
}

async function buildDeps(): Promise<JobDeps> {
  // The admin limit can only lower the env limit; the client caps both at 30.
  const { coupangHourlyLimit } = await getSettings(db);
  return {
    db,
    coupang: createCoupangClientWithDb(db, { hourlyLimit: coupangHourlyLimit }),
    llm,
    now: () => new Date(),
    revalidate,
    subId: process.env.COUPANG_SUB_ID || "mock",
    notify,
    enqueueVideo,
    videoQueueBusy: async () => Object.values(await videoQueue.getJobCounts("active", "waiting", "prioritized")).some((n) => n > 0),
    siteHost,
    // Step 14: built per run, so missing social keys fail only the stats job.
    social: () => {
      const c = createSocialClients(process.env);
      return { key: c.key, youtube: c.youtube, threads: c.threads, instagram: c.instagram };
    },
  };
}

const siteHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "").host || "cashpick.kr";
  } catch {
    return "cashpick.kr";
  }
})();
/** Only read: is the video queue at rest? */
const videoQueue = new Queue(VIDEO_QUEUE, { connection });

/** Step 12d: automatic approvals are reported to the operator (Telegram; secrets masked). */
const notify = async (title: string, detail: string) => {
  // A unique key: the 10-minute duplicate guard is for failures, not for these notices.
  await alerter.notify({ title, detail, key: `notice:${Date.now()}` });
};
/** Step 12d: the video switch chains jobs on the video queue. */
const enqueueVideo: NonNullable<JobDeps["enqueueVideo"]> = (name, payload, options) =>
  enqueueVideoJob(name, { ...payload, trigger: "manual" }, { connection, ...options });

async function process_(job: Job, token?: string) {
  const name = job.name as JobName;
  const payload = parseJobPayload(name, job.data);
  try {
    return await runJob({ name, payload, attempt: job.attemptsMade + 1 }, await buildDeps());
  } catch (e) {
    if (e instanceof JobDeferredError) {
      // Rate limit: wait until the hour frees up. Not a failure and not a retry attempt.
      await job.moveToDelayed(e.retryAt.getTime(), token);
      throw new DelayedError();
    }
    throw e;
  }
}

/** Step 10: admin-triggered reference jobs (YouTube Data API + Gemini). Never retried. */
async function processReference(job: Job) {
  const name = job.name as ReferenceJobName;
  const payload = parseReferenceJobPayload(name, job.data);
  const { youtube, analyzer } = createReferenceClients(db, process.env);
  return runReferenceJob({ name, payload, attempt: job.attemptsMade + 1 }, { db, now: () => new Date(), youtube, analyzer });
}

/** Step 11: admin-triggered video jobs (script, voice, render hand-off). Never retried. */
async function processVideo(job: Job) {
  const name = job.name as VideoJobName;
  const payload = parseVideoJobPayload(name, job.data);
  return runVideoJob(
    { name, payload, attempt: job.attemptsMade + 1 },
    {
      db,
      llm,
      now: () => new Date(),
      revalidate,
      enqueueVideo,
      notify,
      siteHost,
      refreshPhotos: (postId: number) => enqueueJob("price-check", { postId, trigger: "manual" }, { connection }),
      // Step 13-1: built per job, so missing keys fail only the upload.
      social: () => createSocialClients(process.env),
      scriptMode: videoScriptMode(process.env),
      // Built per job: a missing key in production fails only the voice job, not the worker.
      voice: () => createVoiceClients(db, process.env),
      // Same for rendering: without the GitHub token only the render job fails.
      render: () => ({ ...createRenderClients(db, process.env), choose: createFootageChooser(llm) }),
      // QA (step 12): one automatic re-render goes back on the same queue.
      qa: () => ({
        ...createQaClients(db, process.env),
        requeueRender: (videoId: number) => enqueueVideoJob("render-video", { videoId, trigger: "manual" }, { connection }),
      }),
    },
  );
}

/** YouTube API policy: clear API metadata older than 30 days (startup, then every 6 hours). */
async function purgeReferences() {
  try {
    const now = new Date();
    const n = await purgeStaleReferenceMetadata(db, now);
    const c = await purgeExpiredYoutubeCache(db, now);
    if (n + c > 0) console.log(`[worker] cleared YouTube data: ${n} old references, ${c} expired search caches`);
  } catch (e) {
    console.warn(`[worker] reference metadata purge failed: ${sanitizeError(e)}`);
  }
}
await purgeReferences();
const purgeTimer = setInterval(() => void purgeReferences(), 6 * 3_600_000);

const queues = {
  coupang: new Queue("coupang", { connection }),
  general: new Queue("general", { connection }),
};

const scheduled = schedulableJobs(process.env);
for (const name of JOB_NAMES) {
  const queue = queues[queueFor(name)];
  if (!scheduled.includes(name)) {
    // Production before Coupang approval: make sure no old schedule keeps firing.
    await queue.removeJobScheduler(`schedule:${name}`);
    continue;
  }
  const { cron } = JOB_SCHEDULES[name];
  await queue.upsertJobScheduler(
    `schedule:${name}`,
    { pattern: cron, tz: JOB_TIMEZONE },
    { name, data: { trigger: "schedule" }, opts: { attempts: JOB_OPTIONS.attempts, backoff: JOB_OPTIONS.backoff } },
  );
}
if (isMockInProduction(process.env)) {
  console.warn("[worker] production + COUPANG_MOCK: Coupang jobs are not scheduled (final approval pending)");
}

const workers = [
  new Worker("coupang", process_, { connection, concurrency: 1 }),
  new Worker("general", process_, { connection, concurrency: 1 }),
  new Worker(REFERENCE_QUEUE, processReference, { connection, concurrency: 1 }),
  new Worker(VIDEO_QUEUE, processVideo, { connection, concurrency: 1 }),
];
const RETRIED_STEPS: ReadonlySet<string> = new Set(["generate-video-script", "generate-video-voice", "render-video", "qa-video"]);
const jobLabel = (name: string) =>
  isReferenceJobName(name)
    ? REFERENCE_JOB_LABELS[name]
    : isVideoJobName(name)
      ? VIDEO_JOB_LABELS[name]
      : (JOB_SCHEDULES[name as JobName]?.label ?? name);
for (const w of workers) {
  w.on("failed", async (job, err) => {
    console.error(`[worker] ${job?.name} failed (attempt ${job?.attemptsMade}): ${sanitizeError(err)}`);
    const attempts = job?.opts.attempts ?? JOB_OPTIONS.attempts;
    if (job && shouldAlertFailure({ attemptsMade: job.attemptsMade, attempts, deferred: err instanceof DelayedError })) {
      // The automation takes this one up again by itself and says so when it keeps failing.
      if (isVideoJobName(job.name) && RETRIED_STEPS.has(job.name) && (await getAutomation(db).catch(() => null))?.videoAutoCreate && (await hasOpenVideoTask(db, job.data).catch(() => null))) return;
      const about = isVideoJobName(job.name) && (job.data.videoId || job.data.postId || job.data.socialPostId) ? `${await videoLabel(db, job.data).catch(() => "영상")}: ` : "";
      void alerter.notify({
        title: `작업 실패: ${jobLabel(job.name)}`,
        detail: `${about}${job.attemptsMade}회 시도 모두 실패했습니다.
${sanitizeError(job && isReferenceJobName(job.name) ? describeReferenceError(err) : job && isVideoJobName(job.name) ? describeVideoJobError(job.name, err) : err)}
/admin/jobs에서 기록을 확인하세요.`,
        key: `job-failed:${job.name}`,
      });
    }
  });
  w.on("completed", (job, result) => console.log(`[worker] ${job.name} done ${JSON.stringify(result)}`));
}

console.log(`[worker] started (COUPANG_MOCK=${mock}, REFERENCE_MOCK=${isReferenceMock(process.env)}, LLM=${llm.model}, VIDEO_SCRIPT=${videoScriptMode(process.env)}). Schedules: ${scheduled.length}/${JOB_NAMES.length} jobs, tz ${JOB_TIMEZONE}`);

async function shutdown() {
  console.log("[worker] shutting down");
  clearInterval(purgeTimer);
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all([...Object.values(queues), videoQueue].map((q) => q.close()));
  await connection.quit();
  await closeDb();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
