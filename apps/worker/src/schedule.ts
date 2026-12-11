// Which jobs may run where. Before Coupang final approval the client runs on fixtures (mock).
// That is fine locally, but in production it would write fake products and .invalid links into
// the real database, so production + mock never runs the Coupang jobs.
import { COUPANG_JOBS, JOB_NAMES, type JobName } from "@repo/jobs";

type Env = Record<string, string | undefined>;

export function isMockInProduction(env: Env): boolean {
  return env.NODE_ENV === "production" && env.COUPANG_MOCK !== "false";
}

/** Jobs to register as cron schedules. */
export function schedulableJobs(env: Env): JobName[] {
  if (!isMockInProduction(env)) return [...JOB_NAMES];
  return JOB_NAMES.filter((name) => !COUPANG_JOBS.has(name));
}

/** Blocks manual runs too (e.g. "지금 실행" in /admin/jobs). */
export function assertJobAllowed(name: JobName, env: Env): void {
  if (isMockInProduction(env) && COUPANG_JOBS.has(name)) {
    throw new Error(`쿠팡 최종 승인 전(COUPANG_MOCK)에는 운영 서버에서 "${name}" 작업을 실행하지 않습니다.`);
  }
}

/** Alert only when every retry failed; a rate-limit deferral is not a failure. */
export function shouldAlertFailure({
  attemptsMade,
  attempts,
  deferred,
}: {
  attemptsMade: number;
  attempts: number;
  deferred: boolean;
}): boolean {
  return !deferred && attemptsMade >= attempts;
}

/** Step 10: production with mock YouTube/Gemini would store fake analyses, so it is blocked. */
export function assertReferenceJobAllowed(env: Env): void {
  if (env.NODE_ENV === "production" && env.REFERENCE_MOCK !== "false") {
    throw new Error("운영 서버에서는 REFERENCE_MOCK=false와 YouTube·Gemini 키를 넣은 뒤에 레퍼런스 작업을 실행합니다.");
  }
}
