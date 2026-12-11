import { afterEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { CACHE_TTL_MS } from "./client";
import { FakeClock } from "./clock";
import { DbCacheStore, DbUsageStore } from "./db-stores";
import { createCoupangClient, createCoupangClientWithDb } from "./factory";
import { MemoryCacheStore, MemoryUsageStore } from "./memory";

// Construction only: no migrations needed, nothing is queried.
const createTestDb = async () => drizzle({ client: new PGlite(), schema });

const stores = () => ({ usage: new MemoryUsageStore(), cache: new MemoryCacheStore() });

afterEach(() => vi.unstubAllGlobals());

describe("createCoupangClient", () => {
  it("uses fixtures and never touches the network when COUPANG_MOCK is not 'false'", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("network must not be used in mock mode");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { usage, cache } = stores();
    const client = createCoupangClient({ env: { COUPANG_MOCK: "true" }, usage, cache });
    const result = await client.search("텐트");
    expect(result.productData.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    // Mock calls are counted separately so they never eat into the real quota.
    expect(usage.entries[0]?.provider).toBe("coupang-mock");
  });

  it("defaults to mock mode when COUPANG_MOCK is unset", () => {
    const { usage, cache } = stores();
    const client = createCoupangClient({ env: {}, usage, cache });
    expect(client.isMock).toBe(true);
  });

  it("reads the hourly limit from COUPANG_HOURLY_LIMIT", () => {
    const { usage, cache } = stores();
    const client = createCoupangClient({ env: { COUPANG_HOURLY_LIMIT: "7" }, usage, cache });
    expect(client.hourlyLimit).toBe(7);
  });

  it("refuses real mode without access and secret keys", () => {
    const { usage, cache } = stores();
    expect(() =>
      createCoupangClient({ env: { COUPANG_MOCK: "false", COUPANG_SUB_ID: "sub" }, usage, cache }),
    ).toThrow(/COUPANG_ACCESS_KEY/);
  });

  it("refuses real mode without a Sub ID (links without one may be excluded from settlement)", () => {
    const { usage, cache } = stores();
    expect(() =>
      createCoupangClient({
        env: { COUPANG_MOCK: "false", COUPANG_ACCESS_KEY: "ak", COUPANG_SECRET_KEY: "sk" },
        usage,
        cache,
      }),
    ).toThrow(/COUPANG_SUB_ID/);
  });

  it("does not leak the secret key in error messages", () => {
    expect.assertions(2);
    const { usage, cache } = stores();
    // Valid keys and Sub ID, so the error comes from the store check, after the secret was read.
    try {
      createCoupangClient({
        env: { COUPANG_MOCK: "false", COUPANG_ACCESS_KEY: "ak", COUPANG_SECRET_KEY: "super-secret-value", COUPANG_SUB_ID: "sub" },
        usage,
        cache,
      });
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect(String(e)).not.toContain("super-secret-value");
    }
  });

  it("caps COUPANG_HOURLY_LIMIT at 30 (account-wide limit in the plan)", () => {
    const { usage, cache } = stores();
    expect(() => createCoupangClient({ env: { COUPANG_HOURLY_LIMIT: "31" }, usage, cache })).toThrow(/30/);
    expect(createCoupangClient({ env: { COUPANG_HOURLY_LIMIT: "30" }, usage, cache }).hourlyLimit).toBe(30);
  });
});

describe("real mode cannot bypass the limit, usage log or cache", () => {
  const realEnv = { COUPANG_MOCK: "false", COUPANG_ACCESS_KEY: "ak", COUPANG_SECRET_KEY: "sk", COUPANG_SUB_ID: "sub" };

  it("rejects in-memory stores (they would reset the limit per process and skip api_usage)", () => {
    const { usage, cache } = stores();
    expect(() => createCoupangClient({ env: realEnv, usage, cache })).toThrow(/DbUsageStore/);
  });

  it("rejects a custom clock (a fake clock would skip the wait)", async () => {
    const db = await createTestDb();
    expect(() =>
      createCoupangClient({
        env: realEnv,
        usage: new DbUsageStore(db),
        cache: new DbCacheStore(db),
        clock: new FakeClock(Date.now()),
      }),
    ).toThrow(/clock/);
  });

  it("rejects a fake db object (it could swallow api_usage writes and report no calls)", () => {
    const fakeDb = { insert: () => ({ values: async () => undefined }), select: () => ({}) };
    expect(() => createCoupangClientWithDb(fakeDb, { env: realEnv })).toThrow(/Drizzle Postgres database/);
  });

  it("builds a real client with a real Drizzle db and the system clock", async () => {
    const client = createCoupangClientWithDb(await createTestDb(), { env: realEnv });
    expect(client.isMock).toBe(false);
  });
});

describe("CACHE_TTL_MS", () => {
  it("cannot be changed at runtime to disable the cache", () => {
    expect(Object.isFrozen(CACHE_TTL_MS)).toBe(true);
    expect(() => {
      (CACHE_TTL_MS as unknown as Record<string, number>).search = 0;
    }).toThrow();
  });
});

describe("package entry point", () => {
  it("exposes only the DB-backed factory, not test helpers or swappable constructors", async () => {
    const api = await import("./index");
    expect(Object.keys(api).sort()).toEqual(
      ["CACHE_TTL_MS", "CoupangApiError", "DEEPLINK_URL_MAX", "RateLimitDeferredError", "SEARCH_KEYWORD_MAX", "createCoupangClientWithDb"].sort(),
    );
  });
});
