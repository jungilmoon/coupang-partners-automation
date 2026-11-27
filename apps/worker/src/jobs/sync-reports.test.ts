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
    // Step 8 seed adds demo report rows; these tests start from an empty report history.
    await db.delete(schema.reportDaily);
    await db.delete(schema.reportOrders);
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

describe("runSyncReports: report_orders (step 8)", () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSeededDb();
    await db.delete(schema.reportDaily);
    await db.delete(schema.reportOrders);
  });

  async function orderRows(db: TestDb) {
    const rows = await db
      .select()
      .from(schema.reportOrders)
      .orderBy(asc(schema.reportOrders.date), asc(schema.reportOrders.coupangProductId));
    return rows.map(({ id: _id, ...r }) => r);
  }

  // From fixtures/coupang/reports-orders.json
  const FIXTURE_ORDER = {
    date: "2026-11-25",
    subId: "mock",
    coupangProductId: "900000001",
    productName: "원터치 텐트 4인용",
    quantity: 1,
    gmv: 89000,
    commission: 2670,
  };

  it("stores each orders-report row in report_orders (yyyy-mm-dd date, product id as text)", async () => {
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect(await orderRows(db)).toEqual([FIXTURE_ORDER]);
  });

  it("does not change the job detail", async () => {
    expect(await runSyncReports(makeDeps(db, { now: NOW }))).toEqual({ rows: 2 });
  });

  it("is idempotent: running twice leaves no duplicate order rows", async () => {
    await runSyncReports(makeDeps(db, { now: NOW }));
    await runSyncReports(makeDeps(db, { now: NOW }));
    expect(await orderRows(db)).toEqual([FIXTURE_ORDER]);
  });

  it("replaces the order rows of every date in the requested range and keeps other dates", async () => {
    await db.insert(schema.reportOrders).values([
      // In the requested range (2026-11-26..27): stale, must disappear.
      { date: "2026-11-26", subId: "mock", coupangProductId: "stale-1", productName: "옛 행", quantity: 5, gmv: 1, commission: 999 },
      { date: "2026-11-27", subId: "other", coupangProductId: "stale-2", productName: null, quantity: 1, gmv: 1, commission: 1 },
      // Outside the range: kept.
      { date: "2026-11-01", subId: "mock", coupangProductId: "old-1", productName: "지난달", quantity: 2, gmv: 20000, commission: 600 },
    ]);
    const deps = makeDeps(db, { now: NOW });
    vi.spyOn(deps.coupang, "reports").mockImplementation(async (kind) =>
      kind === "orders"
        ? [
            { date: "20261126", subId: "mock", productId: 123, productName: "에어프라이어 5L", quantity: 2, gmv: 79800, commission: 2394 },
            { date: "20261127", subId: "mock", productId: 456, productName: "전기포트 1.7L", quantity: 1, gmv: 31900, commission: 957 },
          ]
        : [],
    );

    await runSyncReports(deps);

    expect(await orderRows(db)).toEqual([
      { date: "2026-11-01", subId: "mock", coupangProductId: "old-1", productName: "지난달", quantity: 2, gmv: 20000, commission: 600 },
      { date: "2026-11-26", subId: "mock", coupangProductId: "123", productName: "에어프라이어 5L", quantity: 2, gmv: 79800, commission: 2394 },
      { date: "2026-11-27", subId: "mock", coupangProductId: "456", productName: "전기포트 1.7L", quantity: 1, gmv: 31900, commission: 957 },
    ]);
  });

  it("clears the range even when the orders report is empty", async () => {
    await db.insert(schema.reportOrders).values({
      date: "2026-11-26", subId: "mock", coupangProductId: "stale-1", productName: null, quantity: 1, gmv: 1, commission: 1,
    });
    const deps = makeDeps(db, { now: NOW });
    vi.spyOn(deps.coupang, "reports").mockResolvedValue([]);
    await runSyncReports(deps);
    expect(await orderRows(db)).toEqual([]);
  });

  it("keeps several rows for the same date and product (one per report row)", async () => {
    const deps = makeDeps(db, { now: NOW });
    const row = { date: "20261126", subId: "mock", productId: 123, productName: "에어프라이어 5L", quantity: 1, gmv: 39900, commission: 1197 };
    vi.spyOn(deps.coupang, "reports").mockImplementation(async (kind) => (kind === "orders" ? [row, { ...row }] : []));
    await runSyncReports(deps);
    expect((await orderRows(db)).filter((r) => r.coupangProductId === "123")).toHaveLength(2);
  });
});
