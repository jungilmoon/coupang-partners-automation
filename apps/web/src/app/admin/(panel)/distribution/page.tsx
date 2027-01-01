// Step 13-4: where each rendered video went (five platforms) and the upload kit for the two
// platforms without an API (TikTok, Naver Clip): files, texts to paste, a checklist and a record.
import { buildNaverClipText, buildTiktokCaption, latestStatsByPost, listDistribution, presignR2Url, r2CredentialsFromEnv, videoRenderKeys, type DistributionCell } from "@repo/content";
import { SOCIAL_PLATFORMS, SOCIAL_PLATFORM_LABELS, SOCIAL_POST_STATUS_LABELS, VIDEO_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../action-button";
import { deleteManualPostAction, recordManualPostAction, recordManualStatsAction } from "../actions";
import { CopyText, ManualPostForm, ManualViewsForm } from "./kit-client";

export const metadata = { title: "배포" };

const kstDate = (d: Date) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short" }).format(d);

const CELL_STYLE: Record<string, string> = {
  published: "text-green-700 dark:text-green-400",
  queued: "text-amber-700",
  uploading: "text-amber-700",
  failed: "text-red-600",
  deleted: "text-neutral-500 line-through",
};

function Cell({ cell }: { cell: DistributionCell }) {
  if (!cell) return <span className="text-neutral-400">—</span>;
  const label = cell.status === "published" && cell.visibility === "private" ? "비공개" : SOCIAL_POST_STATUS_LABELS[cell.status];
  const text = <span className={CELL_STYLE[cell.status] ?? ""}>{label}</span>;
  return cell.url ? (
    <a href={cell.url} target="_blank" rel="noopener noreferrer" className="underline">
      {text}
    </a>
  ) : (
    text
  );
}

/** TikTok Studio, where the kit is uploaded and scheduled by hand (operator request, 2026-12-21). */
const TIKTOK_STUDIO = "https://www.tiktok.com/tiktokstudio";
/** Naver Clip has no upload API: the operator uploads in its creator dashboard (operator request, 2026-12-21). */
const NAVER_CLIP_DASHBOARD = "https://clipcreators.naver.com/web/dashboard";

const CHECKLIST = [
  "글 첫 줄이 대가성 문구인지 확인(복사한 글 그대로 붙여 넣기)",
  "AI 생성 표시 켜기(틱톡: 'AI 생성 콘텐츠', 네이버 클립: AI 표시)",
  "광고 표시 켜기(틱톡: 콘텐츠 공개 설정 → 브랜드 콘텐츠)",
  "프로필 링크가 cashpick.kr/links 인지 확인",
  "표지는 내려받은 표지 이미지(영상 첫 화면)로 지정",
];

export default async function DistributionPage() {
  await requireAdmin("operator");
  await connection();
  const db = getDb();
  const rows = await listDistribution(db, { limit: 50 });
  // Step 14: the views typed in for TikTok / Naver Clip (no API), newest per post.
  const manualIds = rows.flatMap((r) => (["tiktok", "naver_clip"] as const).map((pl) => r.platforms[pl]?.id).filter((id): id is number => typeof id === "number"));
  const manualStats = await latestStatsByPost(db, manualIds);
  const r2 = r2CredentialsFromEnv(process.env);
  // One-hour download links, signed with the file name; the files never pass through this server.
  const download = (key: string, filename: string) =>
    r2 ? presignR2Url(r2, { key, expiresSec: 3600, responseContentDisposition: `attachment; filename="${filename}"` }) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold">배포</h1>
        <div className="flex flex-wrap gap-2">
          <a href={TIKTOK_STUDIO} target="_blank" rel="noopener noreferrer" className="btn">
            틱톡 스튜디오 바로가기 ↗
          </a>
          <a href={NAVER_CLIP_DASHBOARD} target="_blank" rel="noopener noreferrer" className="btn">
            네이버 클립 크리에이터 바로가기 ↗
          </a>
        </div>
      </div>
      <p className="text-sm text-neutral-500">
        렌더링이 끝난 영상이 플랫폼마다 어디까지 올라갔는지 봅니다. 유튜브·스레드·인스타그램은 영상 상세에서 올리고(자동 업로드 버튼 포함), API가 없는
        틱톡·네이버 클립은 아래 &ldquo;업로드 키트&rdquo;로 직접 올린 뒤 &ldquo;올렸어요&rdquo;로 기록합니다.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">아직 렌더링이 끝난 영상이 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => {
            const files = videoRenderKeys(r.code);
            const mp4 = download(files.video, `cashpick-${r.code}.mp4`);
            const cover = download(files.cover, `cashpick-${r.code}-cover.jpg`);
            return (
              <li key={r.videoId} className="rounded border border-neutral-300 text-sm dark:border-neutral-700">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3">
                  <Link href={`/admin/videos/${r.videoId}`} className="font-mono font-semibold underline">
                    {r.videoId} · {r.code}
                  </Link>
                  <span className="min-w-0 flex-1 truncate">{r.postTitle}</span>
                  <span className="text-xs text-neutral-500">
                    {VIDEO_STATUS_LABELS[r.status]} · {kstDate(r.createdAt)}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-2 border-t border-neutral-200 px-3 py-2 text-xs dark:border-neutral-800">
                  {SOCIAL_PLATFORMS.map((pl) => (
                    <div key={pl} className="flex flex-col">
                      <span className="text-neutral-500">{SOCIAL_PLATFORM_LABELS[pl]}</span>
                      <Cell cell={r.platforms[pl]} />
                    </div>
                  ))}
                </div>
                <details className="border-t border-neutral-200 dark:border-neutral-800">
                  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold">틱톡·네이버 클립 업로드 키트</summary>
                  <div className="flex flex-col gap-3 px-3 pb-3">
                    <div className="flex flex-wrap gap-2">
                      {mp4 ? (
                        <a href={mp4} className="btn text-xs">
                          영상 내려받기(MP4)
                        </a>
                      ) : (
                        <span className="text-xs text-neutral-500">R2 설정이 없어 내려받을 수 없습니다.</span>
                      )}
                      {cover && (
                        <a href={cover} className="btn text-xs">
                          표지 내려받기(JPG)
                        </a>
                      )}
                      <span className="self-center text-xs text-neutral-500">내려받기 링크는 1시간 동안 유효합니다(새로고침하면 새로 만듭니다).</span>
                    </div>
                    <ul className="list-inside list-disc text-xs text-neutral-600 dark:text-neutral-400">
                      {CHECKLIST.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    {r.script ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        {(["tiktok", "naver_clip"] as const).map((pl) => {
                          const cell = r.platforms[pl];
                          const text = (pl === "tiktok" ? buildTiktokCaption : buildNaverClipText)({ script: r.script!, code: r.code, stock: r.stock });
                          return (
                            <div key={pl} className="flex flex-col gap-2">
                              <CopyText label={pl === "tiktok" ? "틱톡 캡션" : "네이버 클립 설명"} text={text} />
                              {cell?.status === "published" ? (
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span>
                                    올렸다고 기록됨
                                    {cell.url && (
                                      <>
                                        {" · "}
                                        <a href={cell.url} target="_blank" rel="noopener noreferrer" className="underline">
                                          게시물 보기
                                        </a>
                                      </>
                                    )}
                                  </span>
                                  <ActionButton action={deleteManualPostAction.bind(null, cell.id)} label="기록 지우기" />
                                  <ManualViewsForm
                                    action={recordManualStatsAction.bind(null, cell.id)}
                                    current={manualStats.get(cell.id) ? `${(manualStats.get(cell.id)!.views ?? 0).toLocaleString("ko-KR")}회 (${manualStats.get(cell.id)!.date})` : null}
                                  />
                                </div>
                              ) : (
                                <ManualPostForm
                                  action={recordManualPostAction.bind(null, r.videoId, pl)}
                                  label={pl === "tiktok" ? "틱톡에 올렸어요" : "클립에 올렸어요"}
                                  placeholder={pl === "tiktok" ? "https://www.tiktok.com/@... (선택)" : "https://clip.naver.com/... (선택)"}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-red-600">대본을 읽지 못해 복사용 글을 만들 수 없습니다.</p>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
