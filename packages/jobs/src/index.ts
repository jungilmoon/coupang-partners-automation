// @repo/jobs: job names, KST schedules, payload schemas and the enqueue helper (step 7).
// Shared by apps/worker (runs jobs) and apps/web (only enqueues them; never calls Coupang or the LLM).
import { Queue, type ConnectionOptions } from "bullmq";
import { z } from "zod";

export const JOB_NAMES = [
  "price-check",
  "goldbox",
  "topic-suggest",
  "collect-products",
  "generate-drafts",
  "publish-scheduled",
  "sync-reports",
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export const JOB_TIMEZONE = "Asia/Seoul";

/** docs/plan.md "배치 작업 (하루 일정, KST)". */
export const JOB_SCHEDULES: Readonly<Record<JobName, { cron: string; label: string }>> = Object.freeze({
  "price-check": { cron: "0 3 * * *", label: "가격·품절 점검" },
  goldbox: { cron: "40 7 * * *", label: "골드박스 특가 수집" },
  "topic-suggest": { cron: "0 8 * * *", label: "주제 추천" },
  "collect-products": { cron: "30 8 * * *", label: "상품 수집·딥링크" },
  "generate-drafts": { cron: "0 9 * * *", label: "초안 생성" },
  "publish-scheduled": { cron: "*/30 * * * *", label: "예약 발행" },
  "sync-reports": { cron: "30 15 * * *", label: "리포트 동기화" },
});

/** Jobs that call the Coupang API: they share one queue processed one at a time. */
export const COUPANG_JOBS: ReadonlySet<JobName> = new Set<JobName>([
  "price-check",
  "goldbox",
  "topic-suggest",
  "collect-products",
  "sync-reports",
]);

export function queueFor(name: JobName): "coupang" | "general" {
  return COUPANG_JOBS.has(name) ? "coupang" : "general";
}

/** One run plus 3 retries, exponential backoff. Rate-limit deferrals do not use up attempts. */
export const JOB_OPTIONS = Object.freeze({
  attempts: 4,
  backoff: Object.freeze({ type: "exponential" as const, delay: 60_000 }),
  removeOnComplete: 200,
  removeOnFail: 500,
});

export const JobPayloadSchema = z.strictObject({
  topicId: z.number().int().positive().optional(),
  postId: z.number().int().positive().optional(),
  trigger: z.enum(["schedule", "manual"]).default("schedule"),
});
export type JobPayload = z.infer<typeof JobPayloadSchema>;

const ALLOWED_IDS: Record<JobName, "topicId" | "postId" | null> = {
  "price-check": null,
  goldbox: null,
  "topic-suggest": null,
  "collect-products": "topicId",
  "generate-drafts": "postId",
  "publish-scheduled": null,
  "sync-reports": null,
};

export function isJobName(name: string): name is JobName {
  return (JOB_NAMES as readonly string[]).includes(name);
}

/** Validates a payload for a job: only collect-products takes topicId, only generate-drafts takes postId. */
export function parseJobPayload(name: JobName, raw: unknown): JobPayload {
  if (!isJobName(name)) throw new Error(`Unknown job "${String(name)}"`);
  const payload = JobPayloadSchema.parse(raw ?? {});
  const allowed = ALLOWED_IDS[name];
  for (const key of ["topicId", "postId"] as const) {
    if (payload[key] !== undefined && key !== allowed) throw new Error(`Job "${name}" does not accept ${key}`);
  }
  return payload;
}

/** Adds one job to its queue. Validates everything before touching Redis. */
export async function enqueueJob(
  name: JobName,
  payload: unknown,
  { connection }: { connection: ConnectionOptions },
): Promise<void> {
  const data = parseJobPayload(name, payload);
  const queue = new Queue(queueFor(name), { connection });
  try {
    await queue.add(name, data, { ...JOB_OPTIONS });
  } finally {
    await queue.close();
  }
}
