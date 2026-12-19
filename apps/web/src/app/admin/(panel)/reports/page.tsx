import { dailySeries, defaultRange, referrerBreakdown, reportByCategory, reportByPost } from "@repo/content";
import { POST_STATUS_LABELS, type PostStatus } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { BarSeries } from "./bar-series";

export const metadata = { title: "성과 리포트" };

const num = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const pct = (r: number | null) => (r === null ? "-" : `${(r * 100).toFixed(2)}%`);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded border border-neutral-200 p-4 dark:border-neutral-800">
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-neutral-500">{note}</p>}
    </div>
  );
}

export default async function ReportsPage({ searchParams }: PageProps<"/admin/reports">) {
  await requireAdmin();
  await connection();
  const sp = await searchParams;
  const fallback = defaultRange(new Date(), 14);
  let range = { from: isDate(sp.from) ? sp.from : fallback.from, to: isDate(sp.to) ? sp.to : fallback.to };
  if (range.from > range.to) range = { from: range.to, to: range.from };

  const db = getDb();
  const [byPost, byCategory, series, referrers] = await Promise.all([
    reportByPost(db, range),
    reportByCategory(db, range),
    dailySeries(db, range),
    referrerBreakdown(db, range),
  ]);
  const totals = series.reduce(
    (t, d) => ({ clicks: t.clicks + d.clicks, orders: t.orders + d.orders, commission: t.commission + d.commission }),
    { clicks: 0, orders: 0, commission: 0 },
  );
  const qs = `from=${range.from}&to=${range.to}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold">성과 리포트</h1>
          <Link href="/admin/reports/social" className="text-sm underline">
            영상 성과(조회수 → 방문 → 클릭)
          </Link>
        </div>
        <form className="flex flex-wrap items-end gap-2 text-sm" action="/admin/reports">
          <label className="flex flex-col gap-1">
            시작일
            <input type="date" name="from" defaultValue={range.from} className="input py-1" />
          </label>
          <label className="flex flex-col gap-1">
            종료일
            <input type="date" name="to" defaultValue={range.to} className="input py-1" />
          </label>
          <button type="submit" className="btn">
            적용
          </button>
          <a href={`/admin/reports/export?${qs}&groupBy=post`} className="btn">
            글별 CSV
          </a>
          <a href={`/admin/reports/export?${qs}&groupBy=category`} className="btn">
            카테고리별 CSV
          </a>
        </form>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="클릭(/go)" value={num(totals.clicks)} />
        <Stat label="주문(쿠팡 리포트)" value={num(totals.orders)} />
        <Stat label="수수료" value={won(totals.commission)} />
        <Stat label="전환율" value={pct(totals.clicks > 0 ? totals.orders / totals.clicks : null)} note="주문 ÷ 클릭" />
      </div>

      <section className="grid gap-4 lg:grid-cols-3">
        <BarSeries title="일별 클릭" points={series.map((d) => ({ date: d.date, value: d.clicks }))} format={num} />
        <BarSeries title="일별 주문" points={series.map((d) => ({ date: d.date, value: d.orders }))} format={num} />
        <BarSeries title="일별 수수료" points={series.map((d) => ({ date: d.date, value: d.commission }))} format={won} />
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">글별 성과</h2>
        <p className="text-xs text-neutral-500">
          주문·수수료는 쿠팡 주문 리포트의 상품을, 그 상품을 클릭한 글에 클릭 수 비율로 나눈 추정값입니다.
        </p>
        <table className="table-admin">
          <thead>
            <tr>
              <th>글</th>
              <th>카테고리</th>
              <th>상태</th>
              <th className="text-right">클릭</th>
              <th className="text-right">주문</th>
              <th className="text-right">수수료</th>
              <th className="text-right">전환율</th>
            </tr>
          </thead>
          <tbody>
            {byPost.rows.map((r) => (
              <tr key={r.postId}>
                <td>{r.title}</td>
                <td>{r.categoryName ?? "-"}</td>
                <td>{POST_STATUS_LABELS[r.status as PostStatus] ?? r.status}</td>
                <td className="text-right tabular-nums">{num(r.clicks)}</td>
                <td className="text-right tabular-nums">{num(r.orders)}</td>
                <td className="text-right tabular-nums">{won(r.commission)}</td>
                <td className="text-right tabular-nums">{pct(r.conversionRate)}</td>
              </tr>
            ))}
            <tr className="text-neutral-500">
              <td colSpan={4}>글 밖에서 발생(직접 만든 링크, 특가·카테고리 페이지 등)</td>
              <td className="text-right tabular-nums">{num(byPost.unattributed.orders)}</td>
              <td className="text-right tabular-nums">{won(byPost.unattributed.commission)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">카테고리별 성과</h2>
          <table className="table-admin">
            <thead>
              <tr>
                <th>카테고리</th>
                <th className="text-right">클릭</th>
                <th className="text-right">주문</th>
                <th className="text-right">수수료</th>
                <th className="text-right">전환율</th>
              </tr>
            </thead>
            <tbody>
              {byCategory.map((r) => (
                <tr key={r.categoryId ?? "none"}>
                  <td>{r.categoryName}</td>
                  <td className="text-right tabular-nums">{num(r.clicks)}</td>
                  <td className="text-right tabular-nums">{num(r.orders)}</td>
                  <td className="text-right tabular-nums">{won(r.commission)}</td>
                  <td className="text-right tabular-nums">{pct(r.conversionRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">유입 경로별 클릭</h2>
          <table className="table-admin">
            <thead>
              <tr>
                <th>유입 경로</th>
                <th className="text-right">클릭</th>
              </tr>
            </thead>
            <tbody>
              {referrers.map((r) => (
                <tr key={r.source}>
                  <td>{r.source}</td>
                  <td className="text-right tabular-nums">{num(r.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
