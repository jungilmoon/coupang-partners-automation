import { dashboardSummary } from "@repo/content";
import { getSettings } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata = { title: "대시보드" };

function Stat({ label, value, href, warn }: { label: string; value: string; href?: string; warn?: boolean }) {
  const body = (
    <div className={`rounded border p-4 ${warn ? "border-red-300 bg-red-50 dark:bg-red-950" : "border-neutral-200 dark:border-neutral-800"}`}>
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export default async function DashboardPage({ searchParams }: PageProps<"/admin">) {
  await requireAdmin();
  await connection();
  const db = getDb();
  const [summary, settings, { error }] = await Promise.all([
    dashboardSummary(db, { now: new Date() }),
    getSettings(db),
    searchParams,
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">오늘 현황</h1>
      {error === "forbidden" && (
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">운영자만 쓸 수 있는 화면입니다.</p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="검수 대기" value={`${summary.reviewQueue}건`} href="/admin/drafts" />
        <Stat label={`오늘 발행 예정 (상한 ${settings.dailyPublishLimit})`} value={`${summary.scheduledToday}건`} href="/admin/posts" />
        <Stat label="실패한 작업 (24시간)" value={`${summary.failedJobs24h}건`} warn={summary.failedJobs24h > 0} />
        <Stat label="어제 클릭" value={summary.yesterday.clicks.toLocaleString("ko-KR")} />
        <Stat label="어제 주문" value={summary.yesterday.orders.toLocaleString("ko-KR")} />
        <Stat label="어제 수수료" value={won(summary.yesterday.commission)} />
        <Stat
          label={`쿠팡 API 최근 1시간 (상한 ${settings.coupangHourlyLimit})`}
          value={`${summary.coupangCallsLastHour}회`}
          warn={summary.coupangCallsLastHour >= settings.coupangHourlyLimit * 0.8}
        />
      </div>
    </div>
  );
}
