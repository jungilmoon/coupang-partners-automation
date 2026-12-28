import "server-only";
// The web app only puts jobs on the queue. Coupang and LLM calls happen in apps/worker.
import {
  JOB_NAMES,
  JOB_SCHEDULES,
  enqueueJob,
  enqueueReferenceJob,
  enqueueVideoJob,
  queueFor,
  type JobName,
  type ReferenceJobName,
  type VideoJobName,
} from "@repo/jobs";
import type { VideoStyleSetting } from "@repo/db";
import { Queue } from "bullmq";
import { Redis } from "ioredis";

const globalForRedis = globalThis as unknown as { __redis?: Redis };

function connection(): Redis {
  if (!globalForRedis.__redis) {
    globalForRedis.__redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }
  return globalForRedis.__redis;
}

export async function enqueue(name: JobName, payload: { topicId?: number; postId?: number }): Promise<void> {
  await enqueueJob(name, { ...payload, trigger: "manual" }, { connection: connection() });
}

/** Step 10: reference jobs (YouTube search + Gemini analysis) run in the worker. */
export async function enqueueReference(name: ReferenceJobName, payload: { keyword?: string; referenceId?: number }): Promise<void> {
  await enqueueReferenceJob(name, { ...payload, trigger: "manual" }, { connection: connection() });
}

/** Step 11: video jobs (script now; TTS and rendering later) run in the worker. */
export async function enqueueVideo(
  name: VideoJobName,
  payload: { postId: number; style?: VideoStyleSetting } | { videoId: number; freshImages?: boolean } | { socialPostId: number },
): Promise<void> {
  await enqueueVideoJob(name, { ...payload, trigger: "manual" }, { connection: connection() });
}

/** Next run time of each cron schedule, read from the worker's job schedulers (null if unknown). */
export async function nextRuns(): Promise<Partial<Record<JobName, Date | null>>> {
  const out: Partial<Record<JobName, Date | null>> = {};
  try {
    const queues = new Map<string, Queue>();
    for (const name of JOB_NAMES) {
      const qName = queueFor(name);
      if (!queues.has(qName)) queues.set(qName, new Queue(qName, { connection: connection() }));
      const scheduler = await queues.get(qName)!.getJobScheduler(`schedule:${name}`);
      out[name] = scheduler?.next ? new Date(scheduler.next) : null;
    }
  } catch {
    // Redis down or worker never started: the page still shows the static schedule.
  }
  return out;
}

export { JOB_NAMES, JOB_SCHEDULES };
