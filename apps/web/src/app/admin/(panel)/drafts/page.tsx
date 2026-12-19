import { agreementRate, listPostsByStatus, listReviewQueue } from "@repo/content";
import { POST_STATUS_LABELS, getAutomation } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { CHECK_LABELS } from "@/lib/labels";
import { setDraftAutoApproveAction } from "../actions";
import { AgreementNote } from "../agreement-note";
import { AutomationSwitch } from "../automation-switch";
import { StatusButton } from "../posts/status-button";

export const metadata = { title: "검수 큐" };

export default async function DraftsPage() {
  await requireAdmin();
  await connection();
  const db = getDb();
  const [queue, needsUpdate, automation, agreement] = await Promise.all([
    listReviewQueue(db, { now: new Date() }),
    listPostsByStatus(db, ["needs_update"]),
    getAutomation(db),
    agreementRate(db, { kind: "draft" }),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">검수 큐</h1>
      <AutomationSwitch
        title="초안 자동 승인"
        on={automation.draftAutoApprove}
        description="켜면 자동 점검 5종을 모두 통과한 새 초안을 30분 안에 승인하고, 하루 발행 상한 안의 가장 빠른 10:00(한국 시간)에 예약합니다. 점검 실패 글, 영문 주소가 없는 글, 전에 승인된 적이 있는 글(업데이트 필요에서 돌아온 글 등)은 사람이 승인합니다. 자동 승인하면 텔레그램으로 알립니다."
        turnOn={setDraftAutoApproveAction.bind(null, true)}
        turnOff={setDraftAutoApproveAction.bind(null, false)}
        note={
          <>
            <AgreementNote rate={agreement.rate} n={agreement.n} what="자동 점검과 사람 판정" />
            <p className="text-xs text-neutral-500">켜져 있어도 5개 중 1개는 승인하지 않고 &ldquo;샘플 검수&rdquo;로 남깁니다(목록 맨 위). 하루 한도 80%가 넘으면 그날은 자동 승인을 멈춥니다.</p>
          </>
        }
      />
      {needsUpdate.length > 0 && (
        <section className="flex flex-col gap-2 rounded border border-amber-300 p-3 dark:border-amber-700">
          <h2 className="font-semibold">업데이트 필요 ({needsUpdate.length})</h2>
          <p className="text-sm text-neutral-500">
            가격이 10% 이상 바뀌었거나 품절이 된 상품이 있어 사이트에서 내려간 글입니다. &ldquo;검토 시작&rdquo;을 누르면 아래 검수 목록으로 옮겨지고, 확인 뒤 다시 승인할 수 있습니다.
          </p>
          <ul className="flex flex-col gap-2">
            {needsUpdate.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{p.title}</span>
                <StatusButton postId={p.id} to="in_review" label="검토 시작" />
              </li>
            ))}
          </ul>
        </section>
      )}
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
                {d.sampleReviewAt && <span className="badge mr-2 bg-amber-100 text-amber-800">샘플 검수</span>}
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
