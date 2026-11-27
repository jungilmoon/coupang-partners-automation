// 15:30 KST — Coupang Partners reports (updated around 15:00) into report_daily.
// Per (date, sub_id): clicks, orders (quantity), commission. Re-running overwrites, never doubles.
import { schema } from "@repo/db";
import { inArray } from "drizzle-orm";
import { kstCompact } from "./shared";
import type { JobDeps, JobDetail } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (yyyymmdd: string) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export async function runSyncReports(deps: JobDeps): Promise<JobDetail> {
  const { db, coupang } = deps;
  const now = deps.now();
  const range = { startDate: kstCompact(new Date(now.getTime() - DAY_MS)), endDate: kstCompact(now) };

  const [clicks, orders, commission] = [
    await coupang.reports("clicks", range),
    await coupang.reports("orders", range),
    await coupang.reports("commission", range),
  ];

  type Row = { date: string; subId: string; clicks: number; orders: number; commission: number };
  const rows = new Map<string, Row>();
  const get = (r: { date: string; subId?: unknown }) => {
    const date = isoDate(r.date);
    const subId = typeof r.subId === "string" && r.subId ? r.subId : "default";
    const key = `${date}|${subId}`;
    if (!rows.has(key)) rows.set(key, { date, subId, clicks: 0, orders: 0, commission: 0 });
    return rows.get(key)!;
  };
  for (const r of clicks) get(r).clicks += num(r.click);
  for (const r of commission) get(r).commission += num(r.commission);
  for (const r of orders) {
    // Orders only add to rows that the clicks/commission reports created (same date + Sub ID).
    const key = `${isoDate(r.date)}|${typeof r.subId === "string" && r.subId ? r.subId : "default"}`;
    const row = rows.get(key);
    if (row) row.orders += num(r.quantity);
  }

  // Product-level order rows (step 8): replace every date in the requested range and in the
  // response, so re-running never duplicates.
  const days = new Set<string>([isoDate(range.startDate), isoDate(range.endDate), ...orders.map((o) => isoDate(o.date))]);
  for (let d = isoDate(range.startDate); d <= isoDate(range.endDate); d = nextDay(d)) days.add(d);
  await db.delete(schema.reportOrders).where(inArray(schema.reportOrders.date, [...days]));
  const orderRows = orders
    .filter((o) => o.productId !== undefined && o.productId !== null)
    .map((o) => ({
      date: isoDate(o.date),
      subId: typeof o.subId === "string" && o.subId ? o.subId : "default",
      coupangProductId: String(o.productId),
      productName: typeof o.productName === "string" ? o.productName : null,
      quantity: num(o.quantity),
      gmv: num(o.gmv),
      commission: num(o.commission),
    }));
  if (orderRows.length > 0) await db.insert(schema.reportOrders).values(orderRows);

  for (const r of rows.values()) {
    await db
      .insert(schema.reportDaily)
      .values({ date: r.date, subId: r.subId, clicks: r.clicks, orders: r.orders, cancels: 0, commission: r.commission })
      .onConflictDoUpdate({
        target: [schema.reportDaily.date, schema.reportDaily.subId],
        set: { clicks: r.clicks, orders: r.orders, cancels: 0, commission: r.commission },
      });
  }
  return { rows: rows.size };
}
