// Worker entry point (step 7): BullMQ queues + KST cron schedules from docs/plan.md "배치 작업".
// Only this process calls Coupang and the LLM. Coupang jobs run one at a time (rate limit is
// enforced per process inside CoupangClient).
import { createAlerter } from "@repo/alerts";
import { createCoupangClientWithDb } from "@repo/coupang";
import { createDb, getSettings } from "@repo/db";
import { JOB_NAMES, JOB_OPTIONS, JOB_SCHEDULES, JOB_TIMEZONE, parseJobPayload, queueFor, type JobName } from "@repo/jobs";
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { loadRootEnv } from "./env";
import type { JobDeps } from "./jobs";
import { createWorkerLlm } from "./llm";
import { ensureDefaultPrompts } from "./prompts";
import { JobDeferredError, runJob } from "./runner";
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
  };
}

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
];
for (const w of workers) {
  w.on("failed", (job, err) => {
    console.error(`[worker] ${job?.name} failed (attempt ${job?.attemptsMade}): ${sanitizeError(err)}`);
    const attempts = job?.opts.attempts ?? JOB_OPTIONS.attempts;
    if (job && shouldAlertFailure({ attemptsMade: job.attemptsMade, attempts, deferred: err instanceof DelayedError })) {
      void alerter.notify({
        title: `작업 실패: ${JOB_SCHEDULES[job.name as JobName]?.label ?? job.name}`,
        detail: `${job.attemptsMade}회 시도 모두 실패했습니다.
${sanitizeError(err)}
/admin/jobs에서 기록을 확인하세요.`,
        key: `job-failed:${job.name}`,
      });
    }
  });
  w.on("completed", (job, result) => console.log(`[worker] ${job.name} done ${JSON.stringify(result)}`));
}

console.log(`[worker] started (COUPANG_MOCK=${mock}, LLM=${llm.model}). Schedules: ${scheduled.length}/${JOB_NAMES.length} jobs, tz ${JOB_TIMEZONE}`);

async function shutdown() {
  console.log("[worker] shutting down");
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all(Object.values(queues).map((q) => q.close()));
  await connection.quit();
  await closeDb();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
