import { listAdminVideos, listVideoCandidatePosts } from "@repo/content";
import { VIDEO_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { GenerateScriptForm } from "./forms";

export const metadata = { title: "영상" };

const kstDateTime = (d: Date) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(d);

const STATUS_BADGE = {
  script: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  rendering: "bg-amber-100 text-amber-800",
  in_review: "bg-blue-100 text-blue-800",
  distributed: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
} as const;

export default async function VideosPage() {
  await requireAdmin("operator");
  await connection();
  const db = getDb();
  const [videos, candidates] = await Promise.all([listAdminVideos(db), listVideoCandidatePosts(db)]);
  const options = candidates.map((p) => ({
    id: p.id,
    title: p.title,
    label: p.videoStatus === null ? "" : `(영상: ${VIDEO_STATUS_LABELS[p.videoStatus]})`,
    disabled: p.videoStatus !== null && p.videoStatus !== "script" && p.videoStatus !== "failed",
  }));

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">숏폼 영상</h1>
      <p className="text-sm text-neutral-500">
        발행 글의 요약, 고르는 기준, 상품별 추천 대상과 장점을 이어 붙여 장면 5~7개짜리 대본을 만듭니다(LLM을 부르지 않아 무료). 대본에는
        가격과 입력에 없는 숫자를 넣지 않고, 상품은 6개까지 다룹니다. 대가성 문구(첫 3초)와 마지막 &ldquo;프로필 링크 → 코드&rdquo; 장면은 영상
        템플릿이 넣습니다. 음성과 렌더링은 다음 단계(11-2, 11-3)에서 붙습니다.
      </p>

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">대본 만들기</h2>
        <p className="text-sm text-neutral-500">글 하나에 영상 하나입니다. 대본 단계이거나 실패한 영상은 다시 만들면 대본을 덮어씁니다(코드는 그대로).</p>
        <GenerateScriptForm posts={options} />
      </section>

      <table className="table-admin">
        <thead>
          <tr>
            <th>코드</th>
            <th>글</th>
            <th>상태</th>
            <th>랜딩</th>
            <th>수정</th>
          </tr>
        </thead>
        <tbody>
          {videos.length === 0 && (
            <tr>
              <td colSpan={5} className="text-neutral-500">
                아직 영상이 없습니다.
              </td>
            </tr>
          )}
          {videos.map((v) => (
            <tr key={v.id}>
              <td className="font-mono">
                <Link href={`/admin/videos/${v.id}`} className="underline">
                  {v.code}
                </Link>
              </td>
              <td>{v.postTitle}</td>
              <td>
                <span className={`badge ${STATUS_BADGE[v.status]}`}>{VIDEO_STATUS_LABELS[v.status]}</span>
                {v.error && <p className="mt-1 max-w-80 text-xs text-red-600">{v.error}</p>}
              </td>
              <td>
                {v.status !== "failed" && (
                  <a href={`/v/${v.code}`} target="_blank" rel="noreferrer" className="text-sm underline">
                    /v/{v.code}
                  </a>
                )}
              </td>
              <td className="text-xs text-neutral-500">{kstDateTime(v.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
