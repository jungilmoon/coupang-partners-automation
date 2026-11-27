import { ALLOWED_TRANSITIONS, listPostsByStatus } from "@repo/content";
import { POST_STATUS_LABELS, type PostStatus } from "@repo/db";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { RescheduleForm } from "./reschedule-form";
import { StatusButton } from "./status-button";

export const metadata = { title: "발행 글" };

const FILTERS: PostStatus[] = ["scheduled", "published", "needs_update", "unpublished"];
const ACTION_LABELS: Partial<Record<PostStatus, string>> = {
  in_review: "검수로 되돌리기",
  unpublished: "비공개",
  needs_update: "업데이트 필요 표시",
};
const fmt = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(d) : "-";

/** "YYYY-MM-DDTHH:mm" in KST for <input type="datetime-local">. */
const kstLocal = (d: Date) => new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);

export default async function PostsPage({ searchParams }: PageProps<"/admin/posts">) {
  await requireAdmin();
  const { status } = await searchParams;
  const selected = FILTERS.includes(status as PostStatus) ? [status as PostStatus] : FILTERS;
  const posts = await listPostsByStatus(getDb(), selected);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">발행 글</h1>
      <nav className="flex gap-3 text-sm">
        <Link href="/admin/posts" className={selected.length > 1 ? "font-semibold" : ""}>
          전체
        </Link>
        {FILTERS.map((s) => (
          <Link key={s} href={`/admin/posts?status=${s}`} className={selected.length === 1 && selected[0] === s ? "font-semibold" : ""}>
            {POST_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      <table className="table-admin">
        <thead>
          <tr>
            <th>제목</th>
            <th>상태</th>
            <th>예약 시각</th>
            <th>발행 시각</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id}>
              <td>{p.title}</td>
              <td>{POST_STATUS_LABELS[p.status]}</td>
              <td className="tabular-nums">{fmt(p.scheduledAt)}</td>
              <td className="tabular-nums">{fmt(p.publishedAt)}</td>
              <td className="flex flex-wrap gap-1">
                {p.status === "scheduled" && p.scheduledAt && <RescheduleForm postId={p.id} current={kstLocal(p.scheduledAt)} />}
                {ALLOWED_TRANSITIONS[p.status]
                  .filter((to) => ACTION_LABELS[to])
                  .map((to) => (
                    <StatusButton key={to} postId={p.id} to={to} label={ACTION_LABELS[to]!} />
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-neutral-500">품절 상품 교체는 워커의 가격 점검(7단계)과 함께 추가합니다.</p>
    </div>
  );
}
