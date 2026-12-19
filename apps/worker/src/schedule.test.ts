// Step 9: in production, mock Coupang data must never drive real jobs. Until the Partners
// "최종 승인" (COUPANG_MOCK=false), only the non-Coupang jobs are scheduled or allowed to run.
import { COUPANG_JOBS, JOB_NAMES } from "@repo/jobs";
import { describe, expect, it } from "vitest";
import { assertJobAllowed, assertReferenceJobAllowed, isMockInProduction, schedulableJobs, shouldAlertFailure } from "./schedule";

const PROD_MOCK = { NODE_ENV: "production", COUPANG_MOCK: "true" };
const PROD_REAL = { NODE_ENV: "production", COUPANG_MOCK: "false" };
const DEV_MOCK = { NODE_ENV: "development", COUPANG_MOCK: "true" };

describe("isMockInProduction", () => {
  it("is true in production when COUPANG_MOCK is not exactly \"false\"", () => {
    expect(isMockInProduction(PROD_MOCK)).toBe(true);
    expect(isMockInProduction({ NODE_ENV: "production" })).toBe(true);
    expect(isMockInProduction({ NODE_ENV: "production", COUPANG_MOCK: "" })).toBe(true);
    expect(isMockInProduction({ NODE_ENV: "production", COUPANG_MOCK: "FALSE" })).toBe(true);
    expect(isMockInProduction({ NODE_ENV: "production", COUPANG_MOCK: "0" })).toBe(true);
  });

  it("is false in production with the real Coupang API", () => {
    expect(isMockInProduction(PROD_REAL)).toBe(false);
  });

  it("is false outside production, whatever COUPANG_MOCK is", () => {
    expect(isMockInProduction(DEV_MOCK)).toBe(false);
    expect(isMockInProduction({ NODE_ENV: "test", COUPANG_MOCK: "true" })).toBe(false);
    expect(isMockInProduction({ COUPANG_MOCK: "true" })).toBe(false);
    expect(isMockInProduction({})).toBe(false);
  });
});

describe("schedulableJobs", () => {
  it("schedules all 7 jobs in development (mock is fine there)", () => {
    expect(schedulableJobs(DEV_MOCK)).toEqual([...JOB_NAMES]);
    expect(schedulableJobs({})).toEqual([...JOB_NAMES]);
  });

  it("schedules all 7 jobs in production with the real Coupang API", () => {
    expect(schedulableJobs(PROD_REAL)).toEqual([...JOB_NAMES]);
  });

  it("schedules only the non-Coupang jobs in production mock mode, in JOB_NAMES order", () => {
    const jobs = schedulableJobs(PROD_MOCK);
    expect(jobs).toEqual(["generate-drafts", "publish-scheduled", "social-stats", "performance-weekly"]);
    expect(jobs).toEqual(JOB_NAMES.filter((n) => !COUPANG_JOBS.has(n)));
    for (const name of jobs) expect(COUPANG_JOBS.has(name)).toBe(false);
  });

  it("returns a fresh array (callers cannot mutate JOB_NAMES through it)", () => {
    const jobs = schedulableJobs(DEV_MOCK);
    jobs.pop();
    expect(schedulableJobs(DEV_MOCK)).toHaveLength(JOB_NAMES.length);
  });
});

describe("assertJobAllowed", () => {
  it.each([...COUPANG_JOBS])("blocks the Coupang job %s in production mock mode with a 최종 승인 message", (name) => {
    expect(() => assertJobAllowed(name, PROD_MOCK)).toThrow(/최종 승인/);
    expect(() => assertJobAllowed(name, PROD_MOCK)).toThrow(Error);
  });

  it.each(["generate-drafts", "publish-scheduled"] as const)("allows the non-Coupang job %s in production mock mode", (name) => {
    expect(() => assertJobAllowed(name, PROD_MOCK)).not.toThrow();
    expect(assertJobAllowed(name, PROD_MOCK)).toBeUndefined();
  });

  it("allows every job in production with the real Coupang API", () => {
    for (const name of JOB_NAMES) expect(() => assertJobAllowed(name, PROD_REAL)).not.toThrow();
  });

  it("allows every job outside production (local mock runs)", () => {
    for (const name of JOB_NAMES) expect(() => assertJobAllowed(name, DEV_MOCK)).not.toThrow();
  });
});

describe("shouldAlertFailure", () => {
  it("alerts on the final failed attempt", () => {
    expect(shouldAlertFailure({ attemptsMade: 4, attempts: 4, deferred: false })).toBe(true);
  });

  it("alerts when attemptsMade is past attempts", () => {
    expect(shouldAlertFailure({ attemptsMade: 5, attempts: 4, deferred: false })).toBe(true);
  });

  it("does not alert while retries are left", () => {
    expect(shouldAlertFailure({ attemptsMade: 1, attempts: 4, deferred: false })).toBe(false);
    expect(shouldAlertFailure({ attemptsMade: 3, attempts: 4, deferred: false })).toBe(false);
  });

  it("never alerts for a rate-limit deferral (not a failure)", () => {
    expect(shouldAlertFailure({ attemptsMade: 4, attempts: 4, deferred: true })).toBe(false);
    expect(shouldAlertFailure({ attemptsMade: 10, attempts: 4, deferred: true })).toBe(false);
  });

  it("alerts on the only attempt when a job has attempts: 1", () => {
    expect(shouldAlertFailure({ attemptsMade: 1, attempts: 1, deferred: false })).toBe(true);
  });
});

describe("assertReferenceJobAllowed", () => {
  it("blocks production unless REFERENCE_MOCK is exactly false", () => {
    expect(() => assertReferenceJobAllowed({ NODE_ENV: "production" })).toThrow(/REFERENCE_MOCK/);
    expect(() => assertReferenceJobAllowed({ NODE_ENV: "production", REFERENCE_MOCK: "true" })).toThrow();
    expect(() => assertReferenceJobAllowed({ NODE_ENV: "production", REFERENCE_MOCK: "FALSE" })).toThrow();
    expect(() => assertReferenceJobAllowed({ NODE_ENV: "production", REFERENCE_MOCK: "false" })).not.toThrow();
  });

  it("allows mock analyses outside production", () => {
    expect(() => assertReferenceJobAllowed({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertReferenceJobAllowed({})).not.toThrow();
  });
});
