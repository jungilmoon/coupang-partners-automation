import { listJobRuns } from "@repo/content";
import { JOB_STATUS_LABELS, type JobStatus } from "@repo/db";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { JOB_NAMES, JOB_SCHEDULES, nextRuns } from "@/lib/queue";
import { RunJobButton } from "./run-job-button";

export const metadata = { title: "작업 로그" };

const fmt = (d: Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "medium" }).format(d) : "-";

const STATUS_STYLE: Record<JobStatus, string> = {
  running: "bg-blue-100 text-blue-800",
  succeeded: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  deferred: "bg-amber-100 text-amber-800",
};

export default async function JobsPage() {
  await requireAdmin("operator");
  await connection();
  const [runs, next] = await Promise.all([listJobRuns(getDb(), { limit: 50 }), nextRuns()]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">작업 로그</h1>
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">배치 일정 (KST)</h2>
        <table className="table-admin">
          <thead>
            <tr>
              <th>작업</th>
              <th>일정(cron)</th>
              <th>다음 실행</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {JOB_NAMES.map((name) => (
              <tr key={name}>
                <td>
                  {JOB_SCHEDULES[name].label} <span className="text-xs text-neutral-500">({name})</span>
                </td>
                <td className="font-mono text-xs">{JOB_SCHEDULES[name].cron}</td>
                <td className="tabular-nums">{next[name] === undefined ? "워커 확인 불가" : fmt(next[name])}</td>
                <td>
                  <RunJobButton name={name} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-neutral-500">
          지금 실행을 누르면 작업이 큐에 들어가고 워커가 실행합니다. 실패하면 3회까지 다시 시도하고, 쿠팡 호출 한도에 걸리면
          한도가 풀리는 시각으로 미룹니다.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">최근 실행 기록</h2>
        {runs.length === 0 && <p className="text-sm text-neutral-500">아직 실행 기록이 없습니다.</p>}
        <table className="table-admin">
          <thead>
            <tr>
              <th>시작</th>
              <th>작업</th>
              <th>상태</th>
              <th>방식</th>
              <th>시도</th>
              <th>결과</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td className="tabular-nums">{fmt(r.startedAt)}</td>
                <td>{(JOB_SCHEDULES as Record<string, { label: string }>)[r.name]?.label ?? r.name}</td>
                <td>
                  <span className={`badge ${STATUS_STYLE[r.status]}`}>{JOB_STATUS_LABELS[r.status]}</span>
                </td>
                <td>{r.trigger === "manual" ? "수동" : "일정"}</td>
                <td className="tabular-nums">{r.attempt}</td>
                <td className="max-w-md text-xs">
                  {r.error ? <span className="text-red-700">{r.error}</span> : r.detail ? JSON.stringify(r.detail) : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
