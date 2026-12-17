import { ASSEMBLED_SCRIPT_MODEL, DISCLOSURE_TEXT, estimateNarrationSec, getAdminVideo, VIDEO_SCRIPT_MAX_SEC } from "@repo/content";
import { VIDEO_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata = { title: "영상 대본" };

const SCENE_KIND_LABELS = { intro: "도입", product: "상품", compare: "비교", summary: "정리" } as const;

export default async function VideoPage({ params }: PageProps<"/admin/videos/[id]">) {
  await requireAdmin("operator");
  await connection();
  const video = await getAdminVideo(getDb(), Number.parseInt((await params).id, 10));
  if (!video) notFound();
  const names = new Map(video.products.map((p) => [p.productId, p.name]));
  const script = video.script;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="text-xl font-semibold">영상 {video.code}</h1>
        <span className="badge bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">{VIDEO_STATUS_LABELS[video.status]}</span>
        <span className="text-xs text-neutral-500">{video.llmModel === ASSEMBLED_SCRIPT_MODEL ? "가이드 글로 조립(무료)" : (video.llmModel ?? "-")}</span>
      </div>
      <p className="text-sm">
        원본 글: <Link href={`/guide/${video.postSlug}`} className="underline">{video.postTitle}</Link>
        {video.status !== "failed" && (
          <>
            {" · "}랜딩:{" "}
            <a href={`/v/${video.code}`} target="_blank" rel="noreferrer" className="underline">
              /v/{video.code}
            </a>
          </>
        )}
      </p>
      {video.error && <p className="rounded bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{video.error}</p>}

      {script ? (
        <>
          <p className="text-sm text-neutral-500">
            내레이션 예상 길이 약 {estimateNarrationSec(script)}초(최대 {VIDEO_SCRIPT_MAX_SEC}초). 템플릿이 앞에 대가성 문구, 끝에 코드 장면을 붙입니다.
          </p>
          <ol className="flex flex-col gap-2">
            <li className="rounded border border-dashed border-neutral-300 p-3 text-sm dark:border-neutral-700">
              <p className="text-xs text-neutral-500">템플릿 고정 · 첫 3초 이상</p>
              <p>{DISCLOSURE_TEXT}</p>
            </li>
            <li className="rounded border border-neutral-300 p-3 dark:border-neutral-700">
              <p className="text-xs text-neutral-500">훅(첫 화면)</p>
              <p className="font-semibold">{script.hook}</p>
            </li>
            {script.scenes.map((s, i) => (
              <li key={i} className="flex flex-col gap-1 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
                <p className="text-xs text-neutral-500">
                  장면 {i + 1} · {SCENE_KIND_LABELS[s.kind]}
                  {s.productId !== undefined && ` · ${names.get(s.productId) ?? "알 수 없는 상품"}`}
                </p>
                <p>
                  <span className="text-neutral-500">내레이션 </span>
                  {s.narration}
                </p>
                <p>
                  <span className="text-neutral-500">자막 </span>
                  {s.caption}
                </p>
              </li>
            ))}
            <li className="rounded border border-dashed border-neutral-300 p-3 text-sm dark:border-neutral-700">
              <p className="text-xs text-neutral-500">템플릿 고정 · 마지막 장면</p>
              <p>프로필 링크 → {video.code}</p>
            </li>
          </ol>
        </>
      ) : (
        <p className="text-sm text-neutral-500">아직 대본이 없습니다.</p>
      )}
    </div>
  );
}
