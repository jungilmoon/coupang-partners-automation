// Step 7: the worker passes settings.coupang_hourly_limit as `hourlyLimit`.
// The effective limit is min(env limit, hourlyLimit), and it can never go above 30.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FakeClock } from "./clock";
import { RateLimitDeferredError } from "./errors";
import { createCoupangClientWithDb } from "./factory";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));
const HOUR = 3_600_000;
const START = Date.parse("2026-11-27T00:00:00Z");

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

const mockEnv = (extra: Record<string, string> = {}) => ({ COUPANG_MOCK: "true", ...extra });
const realEnv = { COUPANG_MOCK: "false", COUPANG_ACCESS_KEY: "ak", COUPANG_SECRET_KEY: "sk", COUPANG_SUB_ID: "sub" };

describe("createCoupangClientWithDb({ hourlyLimit })", () => {
  it("uses the admin limit when it is lower than the env limit", async () => {
    const client = createCoupangClientWithDb(await createTestDb(), { env: mockEnv(), hourlyLimit: 2 });
    expect(client.hourlyLimit).toBe(2);
  });

  it("keeps the env limit when the admin limit is higher (the admin value can only lower it)", async () => {
    const client = createCoupangClientWithDb(await createTestDb(), {
      env: mockEnv({ COUPANG_HOURLY_LIMIT: "5" }),
      hourlyLimit: 10,
    });
    expect(client.hourlyLimit).toBe(5);
  });

  it("defaults to the env limit (20) when hourlyLimit is omitted", async () => {
    const client = createCoupangClientWithDb(await createTestDb(), { env: mockEnv() });
    expect(client.hourlyLimit).toBe(20);
  });

  it("never goes above 30 even if a larger hourlyLimit is passed", async () => {
    const db = await createTestDb();
    let client;
    try {
      client = createCoupangClientWithDb(db, { env: mockEnv({ COUPANG_HOURLY_LIMIT: "30" }), hourlyLimit: 31 });
    } catch (e) {
      // Throwing is also acceptable, as long as it names the cap.
      expect(String(e)).toMatch(/30/);
      return;
    }
    expect(client.hourlyLimit).toBeLessThanOrEqual(30);
  });

  it.each([0, -1, 1.5, Number.NaN])("throws for hourlyLimit %s", async (hourlyLimit) => {
    const db = await createTestDb();
    expect(() => createCoupangClientWithDb(db, { env: mockEnv(), hourlyLimit })).toThrow();
  });

  it("applies the lower limit in real mode too", async () => {
    const client = createCoupangClientWithDb(await createTestDb(), { env: realEnv, hourlyLimit: 3 });
    expect(client.isMock).toBe(false);
    expect(client.hourlyLimit).toBe(3);
  });

  it("waits (does not fail) on the 3rd call within the hour when hourlyLimit is 2", async () => {
    const db = await createTestDb();
    const clock = new FakeClock(START);
    const client = createCoupangClientWithDb(db, { env: mockEnv(), clock, hourlyLimit: 2 });
    // Different keywords so the cache does not answer.
    await client.search("텐트");
    await client.search("의자");
    expect(clock.sleeps).toEqual([]);
    await client.search("랜턴");
    expect(clock.sleeps).toHaveLength(1);
    expect(clock.now()).toBeGreaterThanOrEqual(START + HOUR);
  });

  it("defers with RateLimitDeferredError when the wait exceeds COUPANG_MAX_WAIT_MS", async () => {
    const db = await createTestDb();
    const clock = new FakeClock(START);
    const client = createCoupangClientWithDb(db, {
      env: mockEnv({ COUPANG_MAX_WAIT_MS: "1000" }),
      clock,
      hourlyLimit: 1,
    });
    await client.search("텐트");
    const err = await client.search("의자").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitDeferredError);
    expect((err as RateLimitDeferredError).retryAt.getTime()).toBe(START + HOUR);
  });
});
