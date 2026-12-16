import { ALLOWED_TRANSITIONS, PAGE_SIZE_OPTIONS, pagePostsByStatus } from "@repo/content";
import { POST_STATUS_LABELS, type PostStatus } from "@repo/db";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { Pagination } from "../pagination";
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

/** URL for the list; defaults (all statuses, page 1, 20 per page) stay out of the query string. */
function postsHref({ status, page = 1, size }: { status?: PostStatus; page?: number; size: number }) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (size !== PAGE_SIZE_OPTIONS[0]) params.set("size", String(size));
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/admin/posts?${s}` : "/admin/posts";
}

const intParam = (v: string | string[] | undefined) => (typeof v === "string" ? Number.parseInt(v, 10) : undefined);

export default async function PostsPage({ searchParams }: PageProps<"/admin/posts">) {
  await requireAdmin();
  const sp = await searchParams;
  const status = FILTERS.includes(sp.status as PostStatus) ? (sp.status as PostStatus) : undefined;
  const selected = status ? [status] : FILTERS;
  const {
    items: posts,
    total,
    page,
    pageCount,
    pageSize,
  } = await pagePostsByStatus(getDb(), selected, { page: intParam(sp.page), pageSize: intParam(sp.size) });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">발행 글</h1>
      <nav className="flex gap-3 text-sm">
        <Link href={postsHref({ size: pageSize })} className={!status ? "font-semibold" : ""}>
          전체
        </Link>
        {FILTERS.map((s) => (
          <Link key={s} href={postsHref({ status: s, size: pageSize })} className={status === s ? "font-semibold" : ""}>
            {POST_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-neutral-500 tabular-nums">
          {total.toLocaleString("ko-KR")}개 · {page}/{pageCount}쪽
        </span>
        <span className="flex items-center gap-1">
          <span className="text-neutral-500">한 화면에</span>
          {PAGE_SIZE_OPTIONS.map((n) =>
            n === pageSize ? (
              <span key={n} aria-current="true" className="btn font-semibold">
                {n}개
              </span>
            ) : (
              <Link key={n} href={postsHref({ status, size: n })} className="btn">
                {n}개
              </Link>
            ),
          )}
        </span>
      </div>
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
          {posts.length === 0 && (
            <tr>
              <td colSpan={5} className="text-neutral-500">
                해당하는 글이 없습니다.
              </td>
            </tr>
          )}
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
      <Pagination page={page} pageCount={pageCount} hrefFor={(n) => postsHref({ status, page: n, size: pageSize })} label="발행 글 쪽" />
      <p className="text-xs text-neutral-500">품절 상품 교체는 워커의 가격 점검(7단계)과 함께 추가합니다.</p>
    </div>
  );
}
