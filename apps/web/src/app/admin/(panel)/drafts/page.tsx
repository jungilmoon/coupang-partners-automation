import { listReviewQueue } from "@repo/content";
import { POST_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { CHECK_LABELS } from "@/lib/labels";

export const metadata = { title: "검수 큐" };

export default async function DraftsPage() {
  await requireAdmin();
  await connection();
  const queue = await listReviewQueue(getDb(), { now: new Date() });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">검수 큐</h1>
      {queue.length === 0 && <p className="text-sm text-neutral-500">검수할 초안이 없습니다.</p>}
      <table className="table-admin">
        <thead>
          <tr>
            <th>제목</th>
            <th>상태</th>
            <th>자동 점검</th>
            <th>수정</th>
          </tr>
        </thead>
        <tbody>
          {queue.map((d) => (
            <tr key={d.id}>
              <td>
                <Link href={`/admin/drafts/${d.id}`} className="underline">
                  {d.title}
                </Link>
              </td>
              <td>{POST_STATUS_LABELS[d.status]}</td>
              <td>
                {d.formatError ? (
                  <span className="badge bg-red-100 text-red-800">형식 오류</span>
                ) : d.passed ? (
                  <span className="badge bg-green-100 text-green-800">통과</span>
                ) : (
                  <span className="badge bg-red-100 text-red-800">
                    실패: {d.failedChecks.map((c) => CHECK_LABELS[c]).join(", ")}
                  </span>
                )}
              </td>
              <td className="text-xs text-neutral-500">
                {new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(d.updatedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
