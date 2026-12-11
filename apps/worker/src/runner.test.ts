// Job runner: every run is logged in `jobs`; rate-limit waits are deferred, not failed;
// error text never contains keys or signatures.
import { RateLimitDeferredError } from "@repo/coupang";
import { schema } from "@repo/db";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobDeferredError, runJob, runReferenceJob, sanitizeError } from "./runner";
import type { ReferenceDeps } from "./jobs/references";
import { MOCK_ANALYSIS, YoutubeApiError, mockVideos } from "@repo/video";
import { createSeededDb, makeDeps, type TestDb } from "./test-helpers";

async function jobRows(db: TestDb) {
  return db.select().from(schema.jobs).orderBy(asc(schema.jobs.id));
}

describe("sanitizeError", () => {
  it("uses Error.message, or String() for anything else", () => {
    expect(sanitizeError(new Error("boom"))).toBe("boom");
    expect(sanitizeError("plain text")).toBe("plain text");
    expect(sanitizeError(42)).toBe("42");
  });

  it("removes Authorization header values", () => {
    const out = sanitizeError(new Error("request failed. Authorization: Bearer abc.def.ghi"));
    expect(out).not.toContain("abc.def.ghi");
    expect(out).toContain("[redacted]");
  });

  it("removes Coupang CEA signatures", () => {
    const sig = "CEA algorithm=HmacSHA256, access-key=AK123, signed-date=261127T000000Z, signature=deadbeefcafebabe";
    const out = sanitizeError(new Error(`HTTP 401 with header ${sig}`));
    expect(out).not.toContain("AK123");
    expect(out).not.toContain("deadbeefcafebabe");
    expect(out).toContain("[redacted]");
  });

  it("removes Anthropic API keys", () => {
    const out = sanitizeError(new Error("invalid x-api-key sk-ant-api03-AbCdEf_123-xyz"));
    expect(out).not.toContain("sk-ant-api03-AbCdEf_123-xyz");
    expect(out).not.toContain("AbCdEf");
    expect(out).toContain("[redacted]");
  });

  it("removes Google API keys (YouTube, Gemini)", () => {
    const key = "AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q";
    const out = sanitizeError(new Error(`API key not valid: ${key}`));
    expect(out).not.toContain(key);
    expect(out).toContain("[redacted]");
  });

  it("removes secret, key and signature query values", () => {
    const out = sanitizeError(new Error("GET https://x.invalid/a?secret=s3cr3t&key=k3y&signature=s1g&limit=5"));
    expect(out).not.toContain("s3cr3t");
    expect(out).not.toContain("k3y");
    expect(out).not.toContain("s1g");
    expect(out).toContain("limit=5");
    expect(out).toContain("[redacted]");
  });

  it("caps the message at 1000 characters", () => {
    expect(sanitizeError(new Error("x".repeat(5000))).length).toBeLessThanOrEqual(1000);
  });

  it("leaves harmless messages alone", () => {
    expect(sanitizeError(new Error("Topic 4 not found"))).toBe("Topic 4 not found");
  });
});

describe("runJob", () => {
  let db: TestDb;
  let deps: ReturnType<typeof makeDeps>;

  beforeEach(async () => {
    db = await createSeededDb(); // seed truncates jobs
    deps = makeDeps(db);
  });

  it("logs a running row before the handler runs, then succeeded with the detail", async () => {
    let seenDuringRun: { status: string; name: string }[] = [];
    const result = await runJob({ name: "goldbox", payload: { trigger: "manual" }, attempt: 2 }, deps, {
      goldbox: async () => {
        seenDuringRun = (await jobRows(db)).map((r) => ({ status: r.status, name: r.name }));
        return { deals: 3 };
      },
    });

    expect(result).toEqual({ deals: 3 });
    expect(seenDuringRun).toEqual([{ status: "running", name: "goldbox" }]);
    const [row] = await jobRows(db);
    expect(row).toMatchObject({ name: "goldbox", status: "succeeded", trigger: "manual", attempt: 2, error: null });
    expect(row!.detail).toEqual({ deals: 3 });
    expect(row!.finishedAt).not.toBeNull();
  });

  it("passes the payload to the handler", async () => {
    let received: unknown;
    await runJob({ name: "collect-products", payload: { trigger: "manual", topicId: 4 }, attempt: 1 }, deps, {
      "collect-products": async (_deps: unknown, payload: unknown) => {
        received = payload;
        return { topics: 0, products: 0, posts: 0 };
      },
    });
    expect(received).toEqual({ trigger: "manual", topicId: 4 });
  });

  it("records the schedule trigger for cron runs", async () => {
    await runJob({ name: "goldbox", payload: { trigger: "schedule" }, attempt: 1 }, deps, {
      goldbox: async () => ({ deals: 0 }),
    });
    expect((await jobRows(db))[0]?.trigger).toBe("schedule");
  });

  it("marks a rate-limit wait as deferred (not failed) and rethrows JobDeferredError with retryAt", async () => {
    const retryAt = new Date("2026-11-27T01:00:00Z");
    const err = await runJob({ name: "price-check", payload: { trigger: "schedule" }, attempt: 1 }, deps, {
      "price-check": async () => {
        throw new RateLimitDeferredError(retryAt);
      },
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(JobDeferredError);
    expect((err as JobDeferredError).retryAt).toBeInstanceOf(Date);
    expect((err as JobDeferredError).retryAt.getTime()).toBe(retryAt.getTime());
    const [row] = await jobRows(db);
    expect(row!.status).toBe("deferred");
    expect(row!.error).toContain(retryAt.toISOString());
    expect(row!.finishedAt).not.toBeNull();
  });

  it("marks other errors failed with a sanitized message and rethrows the original error", async () => {
    const original = new Error("upstream said: Authorization: CEA algorithm=HmacSHA256, signature=topsecretsig");
    const err = await runJob({ name: "sync-reports", payload: { trigger: "schedule" }, attempt: 3 }, deps, {
      "sync-reports": async () => {
        throw original;
      },
    }).catch((e: unknown) => e);

    expect(err).toBe(original);
    const [row] = await jobRows(db);
    expect(row!.status).toBe("failed");
    expect(row!.attempt).toBe(3);
    expect(row!.error).not.toContain("topsecretsig");
    expect(row!.error).toContain("[redacted]");
    expect(row!.finishedAt).not.toBeNull();
  });

  it("logs each attempt as its own row", async () => {
    const failing = { "sync-reports": async () => Promise.reject(new Error("try again")) };
    await runJob({ name: "sync-reports", payload: { trigger: "schedule" }, attempt: 1 }, deps, failing).catch(() => {});
    await runJob({ name: "sync-reports", payload: { trigger: "schedule" }, attempt: 2 }, deps, failing).catch(() => {});
    expect((await jobRows(db)).map((r) => [r.attempt, r.status])).toEqual([
      [1, "failed"],
      [2, "failed"],
    ]);
  });

  it("throws for an unknown job name", async () => {
    await expect(
      runJob({ name: "publish-everything" as never, payload: { trigger: "manual" }, attempt: 1 }, deps, {}),
    ).rejects.toThrow();
  });

  it("uses the real handlers by default (sync-reports in mock mode)", async () => {
    const result = await runJob({ name: "sync-reports", payload: { trigger: "manual" }, attempt: 1 }, deps);
    expect(result).toEqual({ rows: 2 });
    const [row] = await jobRows(db);
    expect(row).toMatchObject({ name: "sync-reports", status: "succeeded", trigger: "manual" });
    expect(row!.detail).toEqual({ rows: 2 });
  });
});

// Step 9: production with mock Coupang data must not run Coupang jobs (until 최종 승인).
describe("runJob in production mock mode", () => {
  const PROD_MOCK = { NODE_ENV: "production", COUPANG_MOCK: "true" };
  const PROD_REAL = { NODE_ENV: "production", COUPANG_MOCK: "false" };
  let db: TestDb;
  let deps: ReturnType<typeof makeDeps>;

  beforeEach(async () => {
    db = await createSeededDb();
    deps = makeDeps(db);
  });

  it("records a failed row mentioning 최종 승인 and throws, without calling the Coupang job handler", async () => {
    const handler = vi.fn(async () => ({ deals: 3 }));
    await expect(
      runJob({ name: "goldbox", payload: { trigger: "schedule" }, attempt: 1 }, deps, { goldbox: handler }, { env: PROD_MOCK }),
    ).rejects.toThrow(/최종 승인/);

    expect(handler).not.toHaveBeenCalled();
    const rows = await jobRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "goldbox", status: "failed", trigger: "schedule", attempt: 1 });
    expect(rows[0]!.error).toContain("최종 승인");
    expect(rows[0]!.finishedAt).not.toBeNull();
  });

  it("blocks every Coupang job, including manual runs", async () => {
    for (const name of ["price-check", "topic-suggest", "collect-products", "sync-reports"] as const) {
      const handler = vi.fn(async () => ({}));
      await expect(
        runJob({ name, payload: { trigger: "manual" }, attempt: 1 }, deps, { [name]: handler }, { env: PROD_MOCK }),
      ).rejects.toThrow(/최종 승인/);
      expect(handler).not.toHaveBeenCalled();
    }
    expect((await jobRows(db)).map((r) => r.status)).toEqual(["failed", "failed", "failed", "failed"]);
  });

  it("does not treat the block as a rate-limit deferral", async () => {
    const err = await runJob(
      { name: "price-check", payload: { trigger: "schedule" }, attempt: 1 },
      deps,
      { "price-check": async () => ({}) },
      { env: PROD_MOCK },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(JobDeferredError);
  });

  it("runs non-Coupang jobs normally in the same env", async () => {
    const handler = vi.fn(async () => ({ published: 0 }));
    const result = await runJob(
      { name: "publish-scheduled", payload: { trigger: "schedule" }, attempt: 1 },
      deps,
      { "publish-scheduled": handler },
      { env: PROD_MOCK },
    );
    expect(result).toEqual({ published: 0 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await jobRows(db))[0]).toMatchObject({ name: "publish-scheduled", status: "succeeded" });
  });

  it("runs Coupang jobs in production once COUPANG_MOCK=false", async () => {
    const handler = vi.fn(async () => ({ deals: 1 }));
    await runJob({ name: "goldbox", payload: { trigger: "schedule" }, attempt: 1 }, deps, { goldbox: handler }, { env: PROD_REAL });
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await jobRows(db))[0]!.status).toBe("succeeded");
  });

  it("runs Coupang jobs with mock data outside production", async () => {
    const handler = vi.fn(async () => ({ deals: 1 }));
    await runJob(
      { name: "goldbox", payload: { trigger: "schedule" }, attempt: 1 },
      deps,
      { goldbox: handler },
      { env: { NODE_ENV: "development", COUPANG_MOCK: "true" } },
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("runReferenceJob", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createSeededDb();
  });

  const refDeps = (fail = false): ReferenceDeps => ({
    db,
    now: () => new Date("2026-12-11T00:00:00Z"),
    youtube: { searchShorts: async (k) => mockVideos(k), getVideos: async () => [] },
    analyzer: {
      model: "fake",
      analyze: async () => {
        if (fail) throw new Error("API key not valid: AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q");
        return structuredClone(MOCK_ANALYSIS);
      },
    },
  });

  it("records a manual run with its detail in jobs", async () => {
    const detail = await runReferenceJob(
      { name: "reference-search", payload: { keyword: "텐트", trigger: "manual" }, attempt: 1 },
      refDeps(),
      { env: {} },
    );
    expect(detail).toMatchObject({ added: 5, analyzed: 5 });
    const [row] = await jobRows(db);
    expect(row).toMatchObject({ name: "reference-search", status: "succeeded", trigger: "manual", detail });
  });

  it("records a failure with a sanitized error", async () => {
    await expect(
      runReferenceJob({ name: "reference-search", payload: { keyword: "텐트", trigger: "manual" }, attempt: 1 }, refDeps(true), { env: {} }),
    ).rejects.toThrow();
    const [row] = await jobRows(db);
    expect(row!.status).toBe("failed");
    expect(row!.error).not.toContain("AIzaSy");
  });

  it("stores YouTube failures of the job in Korean", async () => {
    const deps = refDeps();
    deps.youtube.searchShorts = async () => {
      throw new YoutubeApiError("YouTube API search failed: HTTP 403 quotaExceeded The request cannot be completed");
    };
    await expect(
      runReferenceJob({ name: "reference-search", payload: { keyword: "텐트", trigger: "manual" }, attempt: 1 }, deps, { env: {} }),
    ).rejects.toThrow();
    const [row] = await jobRows(db);
    expect(row!.error).toContain("유튜브 API 할당량");
  });

  it("is blocked in production while REFERENCE_MOCK is not false (no fake analyses in the real DB)", async () => {
    await expect(
      runReferenceJob({ name: "reference-search", payload: { keyword: "텐트", trigger: "manual" }, attempt: 1 }, refDeps(), {
        env: { NODE_ENV: "production" },
      }),
    ).rejects.toThrow(/REFERENCE_MOCK/);
    const [row] = await jobRows(db);
    expect(row!.status).toBe("failed");
    expect(await db.select().from(schema.videoReferences)).toHaveLength(0);
  });
});
