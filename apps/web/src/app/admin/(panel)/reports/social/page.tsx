// Step 14: the short-form funnel per video — platform views → /v visits → product clicks → orders.
import { defaultRange, funnelByCategory, statsCoverage, videoFunnel } from "@repo/content";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata = { title: "영상 성과" };

const num = (n: number | null) => (n === null ? "-" : n.toLocaleString("ko-KR", { maximumFractionDigits: 2 }));
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const PLATFORMS = [
  ["youtube", "유튜브"],
  ["threads", "스레드"],
  ["instagram", "인스타"],
  ["tiktok", "틱톡"],
  ["naver_clip", "클립"],
] as const;
const HINT = {
  youtube: "유튜브는 채널 연결에서 다시 연결하면 됩니다.",
  threads: "스레드는 Meta 앱에 threads_manage_insights 권한을 추가하고 채널 연결에서 다시 연결하세요.",
  instagram: "인스타그램은 instagram_manage_insights 권한이 든 새 로그인 구성으로 다시 연결하세요(구성 ID 변경).",
} as const;

export default async function SocialReportPage({ searchParams }: PageProps<"/admin/reports/social">) {
  await requireAdmin();
  await connection();
  const sp = await searchParams;
  const fallback = defaultRange(new Date(), 14);
  let range = { from: isDate(sp.from) ? sp.from : fallback.from, to: isDate(sp.to) ? sp.to : fallback.to };
  if (range.from > range.to) range = { from: range.to, to: range.from };

  const db = getDb();
  const [rows, coverage] = await Promise.all([videoFunnel(db, range), statsCoverage(db)]);
  const categories = funnelByCategory(rows);
  const missing = (["youtube", "threads", "instagram"] as const).filter((p) => {
    const c = coverage.get(p);
    return c !== undefined && c.posts > 0 && c.withStats === 0;
  });
  const qs = `from=${range.from}&to=${range.to}`;
  const total = rows.reduce(
    (t, r) => ({ views: t.views + r.totalViews, visits: t.visits + r.visits, clicks: t.clicks + r.clicks, orders: t.orders + r.orders, commission: t.commission + r.commission }),
    { views: 0, visits: 0, clicks: 0, orders: 0, commission: 0 },
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">영상 성과</h1>
          <p className="text-xs text-neutral-500">
            플랫폼 조회수(매일 05:00 수집, 기간 끝날까지의 최신값) → /v 방문 → /v에서 누른 상품 클릭 → 주문·수수료(클릭 비율로 나눔). <Link href="/admin/reports" className="underline">글 성과 리포트</Link>
          </p>
        </div>
        <form className="flex flex-wrap items-end gap-2 text-sm" action="/admin/reports/social">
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
          <a href={`/admin/reports/social/export?${qs}&groupBy=video`} className="btn">
            영상별 CSV
          </a>
          <a href={`/admin/reports/social/export?${qs}&groupBy=category`} className="btn">
            카테고리별 CSV
          </a>
        </form>
      </div>

      {missing.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          <p className="font-semibold">조회수 권한 필요: {missing.map((p) => PLATFORMS.find(([k]) => k === p)![1]).join(", ")}</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {missing.map((p) => (
              <li key={p}>{HINT[p]}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs">첫 수집(매일 05:00) 전이라면 내일 다시 확인하세요.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["플랫폼 조회수", num(total.views)],
          ["/v 방문", num(total.visits)],
          ["상품 클릭(/v)", num(total.clicks)],
          ["주문(추정)", num(total.orders)],
          ["수수료(추정)", won(total.commission)],
        ].map(([label, value]) => (
          <div key={label} className="rounded border border-neutral-200 p-4 dark:border-neutral-800">
            <p className="text-xs text-neutral-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">영상별</h2>
        {rows.length === 0 ? (
          <p className="text-sm text-neutral-500">렌더링이 끝난 영상이 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-neutral-500">
                <tr>
                  <th className="py-1 pr-3">코드</th>
                  <th className="py-1 pr-3">글</th>
                  <th className="py-1 pr-3">카테고리</th>
                  {PLATFORMS.map(([k, label]) => (
                    <th key={k} className="py-1 pr-3 text-right">
                      {label}
                    </th>
                  ))}
                  <th className="py-1 pr-3 text-right">/v 방문</th>
                  <th className="py-1 pr-3 text-right">클릭</th>
                  <th className="py-1 pr-3 text-right">주문</th>
                  <th className="py-1 text-right">수수료</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.videoId} className="border-t border-neutral-200 dark:border-neutral-800">
                    <td className="py-1 pr-3 font-mono">
                      <Link href={`/admin/videos/${r.videoId}`} className="underline">
                        {r.videoId} · {r.code}
                      </Link>
                    </td>
                    <td className="max-w-64 truncate py-1 pr-3">{r.title}</td>
                    <td className="py-1 pr-3">{r.categoryName}</td>
                    {PLATFORMS.map(([k]) => (
                      <td key={k} className="py-1 pr-3 text-right tabular-nums">
                        {num(r.views[k])}
                      </td>
                    ))}
                    <td className="py-1 pr-3 text-right tabular-nums">{num(r.visits)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{num(r.clicks)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{num(r.orders)}</td>
                    <td className="py-1 text-right tabular-nums">{won(r.commission)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">카테고리별</h2>
        <p className="text-xs text-neutral-500">
          매주 월요일 06:00 &ldquo;주간 성과 반영&rdquo;이 (방문 + 5×클릭) ÷ 조회수를 카테고리끼리 비교해 대기 주제 점수에 최대 +0.20을 더합니다(이유는 주제 화면에 표시).
        </p>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-neutral-500">
            <tr>
              <th className="py-1 pr-3">카테고리</th>
              <th className="py-1 pr-3 text-right">영상</th>
              <th className="py-1 pr-3 text-right">조회수</th>
              <th className="py-1 pr-3 text-right">/v 방문</th>
              <th className="py-1 pr-3 text-right">클릭</th>
              <th className="py-1 pr-3 text-right">주문</th>
              <th className="py-1 text-right">수수료</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.categoryId ?? "none"} className="border-t border-neutral-200 dark:border-neutral-800">
                <td className="py-1 pr-3">{c.categoryName}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(c.videos)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(c.totalViews)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(c.visits)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(c.clicks)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(c.orders)}</td>
                <td className="py-1 text-right tabular-nums">{won(c.commission)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
