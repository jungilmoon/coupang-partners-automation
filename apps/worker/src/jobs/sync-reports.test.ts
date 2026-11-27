// 15:30 KST report sync into report_daily (per date and Sub ID).
import { schema } from "@repo/db";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiUsageCount, createSeededDb, makeDeps, type TestDb } from "../test-helpers";
import { runSyncReports } from "./index";

// 2026-11-27 15:30 KST
const NOW = new Date("2026-11-27T06:30:00Z");

// From fixtures/coupang/reports-*.json
const EXPECTED = [
  { date: "2026-11-24", subId: "mock", clicks: 42, orders: 0, cancels: 0, commission: 0 },
  { date: "2026-11-25", subId: "mock", clicks: 57, orders: 1, cancels: 0, commission: 2670 },
];

async function reportRows(db: TestDb) {
  return db.select().from(schema.reportDaily).orderBy(asc(schema.reportDaily.date), asc(schema.reportDaily.subId));
}

describe("runSyncReports", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("calls the clicks, orders and commission reports once each", async () => {
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect(await apiUsageCount(db, { endpoint: "reports/clicks" })).toBe(1);
    expect(await apiUsageCount(db, { endpoint: "reports/orders" })).toBe(1);
    expect(await apiUsageCount(db, { endpoint: "reports/commission" })).toBe(1);
  });

  it("asks for KST yesterday through today as yyyyMMdd", async () => {
    const deps = makeDeps(db, { now: NOW });
    const spy = vi.spyOn(deps.coupang, "reports");
    await runSyncReports(deps);
    expect(spy).toHaveBeenCalledTimes(3);
    for (const call of spy.mock.calls) expect(call[1]).toEqual({ startDate: "20261126", endDate: "20261127" });
    expect(spy.mock.calls.map((c) => c[0]).sort()).toEqual(["clicks", "commission", "orders"]);
  });

  it("uses KST dates: 15:30 UTC on the 26th is already the 27th in Seoul", async () => {
    const deps = makeDeps(db, { now: new Date("2026-11-26T15:30:00Z") });
    const spy = vi.spyOn(deps.coupang, "reports");
    await runSyncReports(deps);
    expect(spy.mock.calls[0]?.[1]).toEqual({ startDate: "20261126", endDate: "20261127" });
  });

  it("upserts one row per date and Sub ID with clicks, orders (quantity) and commission", async () => {
    const detail = await runSyncReports(makeDeps(db, { now: NOW }));
    expect(detail).toEqual({ rows: 2 });
    expect(await reportRows(db)).toEqual(EXPECTED);
  });

  it("is idempotent: running twice gives the same rows, not doubled numbers", async () => {
    await runSyncReports(makeDeps(db, { now: NOW }));
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect(await reportRows(db)).toEqual(EXPECTED);
  });

  it("overwrites stale numbers for the same date and Sub ID", async () => {
    await db.insert(schema.reportDaily).values({ date: "2026-11-25", subId: "mock", clicks: 1, orders: 9, cancels: 0, commission: 5 });
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect(await reportRows(db)).toEqual(EXPECTED);
  });

  it("keeps rows for other dates", async () => {
    await db.insert(schema.reportDaily).values({ date: "2026-11-01", subId: "mock", clicks: 3, orders: 0, cancels: 0, commission: 0 });
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect((await reportRows(db)).map((r) => r.date)).toEqual(["2026-11-01", "2026-11-24", "2026-11-25"]);
  });
});
