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
  "social-stats",
  "performance-weekly",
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
  // Step 14: platform view counts every morning, and the weekly topic rescore on Mondays.
  "social-stats": { cron: "0 5 * * *", label: "플랫폼 조회수 수집" },
  "performance-weekly": { cron: "0 6 * * 1", label: "주간 성과 반영" },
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
  // With a postId: only looks up that post's product photos again.
  "price-check": "postId",
  goldbox: null,
  "topic-suggest": null,
  "collect-products": "topicId",
  "generate-drafts": "postId",
  "publish-scheduled": null,
  "sync-reports": null,
  "social-stats": null,
  "performance-weekly": null,
};

export function isJobName(name: string): name is JobName {
  return (JOB_NAMES as readonly string[]).includes(name);
}

/** Validates a payload for a job: only collect-products takes topicId, only generate-drafts and price-check take postId. */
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

// --- Step 10: reference analysis jobs ---
// Run only when an admin asks (no cron), on their own queue, one at a time, never retried
// (each attempt may cost a paid Gemini analysis). The worker records them in the jobs table too.

export const REFERENCE_JOB_NAMES = ["reference-search", "reference-analyze"] as const;
export type ReferenceJobName = (typeof REFERENCE_JOB_NAMES)[number];
export const REFERENCE_QUEUE = "references";

export const REFERENCE_JOB_LABELS: Readonly<Record<ReferenceJobName, string>> = Object.freeze({
  "reference-search": "레퍼런스 검색·분석",
  "reference-analyze": "레퍼런스 분석",
});

export const REFERENCE_JOB_OPTIONS = Object.freeze({ attempts: 1, removeOnComplete: 200, removeOnFail: 500 });

export const ReferenceJobPayloadSchema = z.strictObject({
  keyword: z.string().trim().min(1).max(50).optional(),
  referenceId: z.number().int().positive().optional(),
  trigger: z.literal("manual").default("manual"),
});
export type ReferenceJobPayload = z.infer<typeof ReferenceJobPayloadSchema>;

export function isReferenceJobName(name: string): name is ReferenceJobName {
  return (REFERENCE_JOB_NAMES as readonly string[]).includes(name);
}

/** reference-search needs exactly a keyword; reference-analyze needs exactly a referenceId. */
export function parseReferenceJobPayload(name: ReferenceJobName, raw: unknown): ReferenceJobPayload {
  if (!isReferenceJobName(name)) throw new Error(`Unknown reference job "${String(name)}"`);
  const payload = ReferenceJobPayloadSchema.parse(raw ?? {});
  if (name === "reference-search" && (payload.keyword === undefined || payload.referenceId !== undefined)) {
    throw new Error("reference-search takes only a keyword");
  }
  if (name === "reference-analyze" && (payload.referenceId === undefined || payload.keyword !== undefined)) {
    throw new Error("reference-analyze takes only a referenceId");
  }
  return payload;
}

export async function enqueueReferenceJob(
  name: ReferenceJobName,
  payload: unknown,
  { connection }: { connection: ConnectionOptions },
): Promise<void> {
  const data = parseReferenceJobPayload(name, payload);
  const queue = new Queue(REFERENCE_QUEUE, { connection });
  try {
    await queue.add(name, data, { ...REFERENCE_JOB_OPTIONS });
  } finally {
    await queue.close();
  }
}

// --- Step 11: short-form video jobs ---
// Admin-triggered only for now (the "day after publish" schedule comes after rendering, 11-3).
// Own queue, one at a time, never retried (each attempt is a paid LLM call).

export const VIDEO_JOB_NAMES = ["generate-video-script", "generate-video-voice", "render-video", "qa-video", "upload-youtube", "update-youtube", "upload-threads", "delete-threads", "upload-instagram"] as const;
export type VideoJobName = (typeof VIDEO_JOB_NAMES)[number];
export const VIDEO_QUEUE = "video";

export const VIDEO_JOB_LABELS: Readonly<Record<VideoJobName, string>> = Object.freeze({
  "generate-video-script": "영상 대본 생성",
  "generate-video-voice": "영상 음성 생성",
  "render-video": "영상 렌더링",
  "qa-video": "영상 QA 검사",
  "upload-youtube": "유튜브 업로드",
  "update-youtube": "유튜브 정보 업데이트",
  "upload-threads": "스레드 업로드",
  "delete-threads": "스레드 게시물 삭제",
  "upload-instagram": "인스타그램 릴스 업로드",
});

export const VIDEO_JOB_OPTIONS = Object.freeze({ attempts: 1, removeOnComplete: 200, removeOnFail: 500 });

/** A render held up by a used-up free limit is tried again this often, three hours apart. */
export const RENDER_WAITS_MAX = 12;
export const RENDER_WAIT_MS = 3 * 3_600_000;

export const VideoJobPayloadSchema = z.strictObject({
  postId: z.number().int().positive().optional(),
  videoId: z.number().int().positive().optional(),
  /** Step 13: the social_posts row an upload job fills in. */
  socialPostId: z.number().int().positive().optional(),
  /** generate-video-script: the look for this video (the saved setting when missing). */
  style: z.enum(["ad_a", "ad_b", "classic"]).optional(),
  /** render-video: draw the AI pictures again instead of reusing them. */
  freshImages: z.boolean().optional(),
  /** generate-video-script: skip Claude and use a ready-made script. */
  backup: z.boolean().optional(),
  /** generate-video-script: started by the day's list, which comes back in 30 minutes: wait for a better answer before a fallback. */
  daily: z.boolean().optional(),
  /** render-video: no more waiting for a free limit; open scenes show the product. */
  settle: z.boolean().optional(),
  /** render-video: how often it has waited for a free limit (set by the worker). */
  waits: z.number().int().min(1).max(RENDER_WAITS_MAX).optional(),
  /** render-video: the run this retry belongs to; an older one does nothing. */
  waitId: z.string().max(64).optional(),
  trigger: z.literal("manual").default("manual"),
});
export type VideoJobPayload = z.infer<typeof VideoJobPayloadSchema>;

/** Which id each video job takes (exactly that one). */
const VIDEO_JOB_ID: Record<VideoJobName, "postId" | "videoId" | "socialPostId"> = {
  "generate-video-script": "postId",
  "generate-video-voice": "videoId",
  "render-video": "videoId",
  "qa-video": "videoId",
  "upload-youtube": "socialPostId",
  "update-youtube": "socialPostId",
  "upload-threads": "socialPostId",
  "delete-threads": "socialPostId",
  "upload-instagram": "socialPostId",
};

export function isVideoJobName(name: string): name is VideoJobName {
  return (VIDEO_JOB_NAMES as readonly string[]).includes(name);
}

/** generate-video-script takes exactly a postId; the voice and render jobs exactly a videoId. */
export function parseVideoJobPayload(name: VideoJobName, raw: unknown): VideoJobPayload {
  if (!isVideoJobName(name)) throw new Error(`Unknown video job "${String(name)}"`);
  const payload = VideoJobPayloadSchema.parse(raw ?? {});
  const want = VIDEO_JOB_ID[name];
  for (const key of ["postId", "videoId", "socialPostId"] as const) {
    if ((payload[key] !== undefined) !== (key === want)) throw new Error(`${name} takes only a ${want}`);
  }
  if (payload.style !== undefined && name !== "generate-video-script") throw new Error(`${name} takes no style`);
  if (payload.backup !== undefined && name !== "generate-video-script") throw new Error(`${name} takes no backup`);
  if (payload.daily !== undefined && name !== "generate-video-script") throw new Error(`${name} takes no daily`);
  if (payload.settle !== undefined && name !== "render-video") throw new Error(`${name} takes no settle`);
  if (payload.freshImages !== undefined && name !== "render-video") throw new Error(`${name} takes no freshImages`);
  if (payload.waits !== undefined && name !== "render-video") throw new Error(`${name} takes no waits`);
  return payload;
}

export async function enqueueVideoJob(
  name: VideoJobName,
  payload: unknown,
  { connection, delayMs = 0 }: { connection: ConnectionOptions; delayMs?: number },
): Promise<void> {
  const data = parseVideoJobPayload(name, payload);
  const queue = new Queue(VIDEO_QUEUE, { connection });
  try {
    await queue.add(name, data, { ...VIDEO_JOB_OPTIONS, ...(delayMs > 0 ? { delay: delayMs } : {}) });
  } finally {
    await queue.close();
  }
}
