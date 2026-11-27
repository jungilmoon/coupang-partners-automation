// Job runner: every run is logged in `jobs`; rate-limit waits are deferred, not failed;
// error text never contains keys or signatures.
import { RateLimitDeferredError } from "@repo/coupang";
import { schema } from "@repo/db";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { JobDeferredError, runJob, sanitizeError } from "./runner";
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
