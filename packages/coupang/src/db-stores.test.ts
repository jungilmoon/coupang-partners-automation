import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { DbCacheStore, DbUsageStore } from "./db-stores";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

describe("DbUsageStore", () => {
  let usage: DbUsageStore;
  beforeAll(async () => {
    usage = new DbUsageStore(await createTestDb());
  });

  it("records calls and returns call times since a moment, oldest first, per provider", async () => {
    const t0 = Date.parse("2026-11-26T00:00:00Z");
    await usage.record({ provider: "coupang", endpoint: "search", calledAt: new Date(t0 + 2000), status: "200" });
    await usage.record({ provider: "coupang", endpoint: "goldbox", calledAt: new Date(t0 + 1000), status: "200" });
    await usage.record({ provider: "coupang", endpoint: "search", calledAt: new Date(t0 - 5000), status: "200" });
    await usage.record({ provider: "coupang-mock", endpoint: "search", calledAt: new Date(t0 + 1500), status: "200" });

    const all = await usage.callTimes({ provider: "coupang", since: new Date(t0) });
    expect(all.map((d) => d.getTime())).toEqual([t0 + 1000, t0 + 2000]);

    const searches = await usage.callTimes({ provider: "coupang", endpoint: "search", since: new Date(t0) });
    expect(searches.map((d) => d.getTime())).toEqual([t0 + 2000]);
  });
});

describe("DbCacheStore", () => {
  let cache: DbCacheStore;
  beforeAll(async () => {
    cache = new DbCacheStore(await createTestDb());
  });

  it("returns a value until it expires", async () => {
    const now = Date.parse("2026-11-26T00:00:00Z");
    await cache.set("k", { a: 1 }, new Date(now + 1000));
    expect(await cache.get("k", new Date(now))).toEqual({ a: 1 });
    expect(await cache.get("k", new Date(now + 1000))).toBeUndefined();
  });

  it("overwrites an existing key", async () => {
    const now = Date.parse("2026-11-26T00:00:00Z");
    await cache.set("k2", { a: 1 }, new Date(now + 1000));
    await cache.set("k2", { a: 2 }, new Date(now + 1000));
    expect(await cache.get("k2", new Date(now))).toEqual({ a: 2 });
  });

  it("returns undefined for a missing key", async () => {
    expect(await cache.get("missing", new Date())).toBeUndefined();
  });
});
