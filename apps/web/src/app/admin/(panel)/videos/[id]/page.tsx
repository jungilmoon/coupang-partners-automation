import {
  NEW_VIDEO_STYLES,
  VIDEO_STYLE_LABELS,
  ASSEMBLED_SCRIPT_MODEL,
  DISCLOSURE_TEXT,
  TTS_DAILY_CALL_LIMIT,
  TTS_MONTHLY_CALL_LIMIT,
  VIDEO_SCRIPT_MAX_SEC,
  estimateNarrationSec,
  getAdminVideo,
  presignR2Url,
  r2CredentialsFromEnv,
  listSocialAccounts,
  listSocialPosts,
  renderBlockReason,
  ttsUsage,
  videoRenderKeys,
} from "@repo/content";
import { SOCIAL_PLATFORM_LABELS, SOCIAL_POST_STATUS_LABELS, VIDEO_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../../action-button";
import { AutoRefresh } from "../../auto-refresh";
import {
  generateVideoVoiceAction,
  renderVideoAction,
  runVideoQaAction,
  setProductVideoImageAction,
  setVideoStyleAction,
  deleteThreadsAction,
  markInstagramDeletedAction,
  updateYoutubeAction,
  uploadInstagramAction,
  uploadThreadsAction,
  uploadYoutubeAction,
} from "../../actions";

export const metadata = { title: "영상 대본" };

const QA_VERDICT_LABELS = { pass: "통과", fail: "실패", incomplete: "일부 확인 못함" } as const;
const QA_VERDICT_STYLE = {
  pass: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  fail: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  incomplete: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
} as const;
const QA_STATUS_LABELS = { pass: "통과", fail: "실패", skip: "확인 못함" } as const;
const QA_STATUS_STYLE = { pass: "text-green-700", fail: "text-red-600", skip: "text-amber-600" } as const;

const SCENE_KIND_LABELS = { intro: "도입", product: "상품", compare: "비교", summary: "정리" } as const;

export default async function VideoPage({ params }: PageProps<"/admin/videos/[id]">) {
  await requireAdmin("operator");
  await connection();
  const db = getDb();
  const video = await getAdminVideo(db, Number.parseInt((await params).id, 10));
  if (!video) notFound();
  const [usage, socialPosts, accounts] = await Promise.all([ttsUsage(db, new Date()), listSocialPosts(db, video.id), listSocialAccounts(db)]);
  const youtube = accounts.find((a) => a.platform === "youtube");
  const threads = accounts.find((a) => a.platform === "threads");
  const instagram = accounts.find((a) => a.platform === "instagram");
  // An upload still queued or running: its button shows "…올리는 중" and the page refreshes itself.
  const busy = (platform: "youtube" | "threads" | "instagram") => socialPosts.some((p) => p.platform === platform && (p.status === "queued" || p.status === "uploading"));
  // Already up there (private included): no second upload (2026-12-20). Failed/deleted posts do not count.
  const uploaded = (platform: "youtube" | "threads" | "instagram") => !busy(platform) && socialPosts.some((p) => p.platform === platform && p.status === "published");
  const uploadedButton = (title: string) => (
    <button type="button" className="btn" disabled title={title}>
      이미 올라감
    </button>
  );
  // Remounts the buttons when the uploads change, so a held "…올리는 중" label clears once done.
  const uploadKey = (platform: "youtube" | "threads" | "instagram") =>
    `${busy(platform)}-${socialPosts.filter((p) => p.platform === platform).map((p) => `${p.id}:${p.status}`).join(",")}`;
  // The bucket is private: the admin plays narration through a 10-minute signed URL.
  const r2 = r2CredentialsFromEnv(process.env);
  const voiceUrl = video.voiceKey && r2 ? presignR2Url(r2, { key: video.voiceKey, expiresSec: 600 }) : null;
  const files = videoRenderKeys(video.code);
  const signed = (key: string) => (r2 && video.videoKey ? presignR2Url(r2, { key, expiresSec: 600 }) : null);
  const media = { video: signed(files.video), cover: signed(files.cover), og: signed(files.og) };
  const now = new Date();
  const renderBlocked = renderBlockReason(video, now);
  const sec = (ms: number) => (ms / 1000).toFixed(1);
  const names = new Map(video.products.map((p) => [p.productId, p.name]));
  const script = video.script;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="text-xl font-semibold">영상 {video.id}번 · {video.code}</h1>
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

      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <h2 className="font-semibold">음성(Google TTS 무료 한도)</h2>
        <p className="text-xs text-neutral-500">
          장면마다 한 번씩 읽어 하나의 음성 파일(R2)로 합칩니다. 오늘 {usage.today}/{TTS_DAILY_CALL_LIMIT}회 · 이번 달 {usage.month}/
          {TTS_MONTHLY_CALL_LIMIT}회 사용(무료 한도 보호용 상한).
        </p>
        {video.voice ? (
          <>
            <p>
              {video.voice.voice} · 약 {sec(video.voice.totalMs)}초
            </p>
            {voiceUrl ? (
              <audio controls preload="none" src={voiceUrl} className="w-full" />
            ) : (
              <p className="text-xs text-neutral-500">R2 설정이 없어 재생할 수 없습니다(개발 환경의 가짜 음성).</p>
            )}
          </>
        ) : (
          <p className="text-neutral-500">아직 음성이 없습니다.</p>
        )}
        {video.status === "script" && script && (
          <ActionButton action={generateVideoVoiceAction.bind(null, video.id)} label={video.voice ? "음성 다시 만들기" : "음성 만들기"} />
        )}
      </section>

      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <h2 className="font-semibold">영상(GitHub Actions 렌더링)</h2>
        <p className="text-xs text-neutral-500">
          음성과 대본으로 GitHub Actions가 MP4, 세로 표지, 공유 이미지를 만들어 R2에 올립니다. 5분쯤 걸리고, 끝나면 &ldquo;완성(검수 대기)&rdquo;으로 바뀌고 QA 검사가 자동으로 돕니다.
        </p>
        {video.status === "rendering" && <p>렌더링 중입니다({video.updatedAt.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} 시작). 새로고침해서 확인하세요.</p>}
        {media.video ? (
          <div className="flex flex-wrap items-start gap-4">
            <video controls preload="none" poster={media.cover ?? undefined} src={media.video} className="h-[480px] rounded bg-black" />
            <div className="flex flex-col gap-2">
              {video.renderedAt && <p className="text-xs text-neutral-500">렌더링 {video.renderedAt.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</p>}
              {media.og && (
                <>
                  <p className="text-xs text-neutral-500">공유 이미지(og:image)</p>
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from the private bucket */}
                  <img src={media.og} alt="공유 이미지" width={360} height={189} className="rounded border border-neutral-300 dark:border-neutral-700" />
                </>
              )}
              {media.cover && (
                <a href={media.cover} target="_blank" rel="noreferrer" className="underline">
                  세로 표지 열기
                </a>
              )}
            </div>
          </div>
        ) : video.videoKey ? (
          <p className="text-xs text-neutral-500">R2 설정이 없어 영상을 볼 수 없습니다.</p>
        ) : (
          video.status !== "rendering" && <p className="text-neutral-500">아직 영상이 없습니다.</p>
        )}
        <div className="flex flex-col gap-1 border-t border-neutral-200 pt-2 dark:border-neutral-800">
          <p className="text-xs text-neutral-500">
            상품 이미지(쿠팡 API 이미지, 쿠팡 파트너스 답변으로 사용). 판매자나 쿠팡이 블라인드를 요청하면 &quot;이미지 빼기&quot;를 누르고 다시 렌더링하세요.
          </p>
          <ul className="flex flex-col gap-1">
            {video.products.map((p) => (
              <li key={p.productId} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {!p.hasImage ? (
                  <span className="text-xs text-neutral-500">이미지 없음(아이콘)</span>
                ) : p.videoImageOptOut ? (
                  <>
                    <span className="text-xs text-red-600">이미지 뺌</span>
                    <ActionButton action={setProductVideoImageAction.bind(null, p.productId, false)} label="이미지 다시 쓰기" />
                  </>
                ) : (
                  <>
                    <span className="text-xs text-green-700">이미지 사용</span>
                    <ActionButton action={setProductVideoImageAction.bind(null, p.productId, true)} label="이미지 빼기" />
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
        {renderBlocked ? (
          video.status !== "rendering" && <p className="text-xs text-neutral-500">{renderBlocked}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
              <span>
                영상 방식: <b>{VIDEO_STYLE_LABELS[video.style]}</b>
              </span>
              {script?.ad?.shots ? (
                NEW_VIDEO_STYLES.filter((s) => s !== video.style).map((s) => (
                  <ActionButton key={s} action={setVideoStyleAction.bind(null, video.id, s)} label={`${VIDEO_STYLE_LABELS[s]}(으)로 바꾸기`} />
                ))
              ) : (
                <span className="text-xs text-neutral-500">A안·B안으로 만들려면 영상 화면에서 방식을 골라 대본을 다시 만드세요.</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <ActionButton action={renderVideoAction.bind(null, video.id, false)} label={video.videoKey ? "다시 렌더링" : "영상 만들기(렌더링)"} />
              {script?.ad?.shots && video.videoKey && video.style !== "classic" && (
                <ActionButton
                  action={renderVideoAction.bind(null, video.id, true)}
                  label="다른 화면으로 렌더링"
                  title="화면이 대본과 안 맞을 때 씁니다. 지금 쓴 영상을 빼고 다시 찾고, 그림도 새로 그립니다. B안은 AI 영상 비용이 다시 듭니다."
                />
              )}
            </div>
          </>
        )}
      </section>

      {(video.status === "in_review" || video.qa?.report) && (
        <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">QA 리포트</h2>
            {video.qa?.report && (
              <span className={`badge ${QA_VERDICT_STYLE[video.qa.report.verdict]}`}>{QA_VERDICT_LABELS[video.qa.report.verdict]}</span>
            )}
            {video.qa?.report && (
              <span className="text-xs text-neutral-500">
                {new Date(video.qa.report.checkedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} 검사
                {video.qa.autoRetries > 0 && ` · 자동 재렌더링 ${video.qa.autoRetries}회`}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-500">
            렌더링이 끝나면 자동으로 검사합니다(측정값, Whisper 받아쓰기, 상품 사진 확인, 계산 검사. 모두 무료 한도). 렌더링 오류는 한 번 자동으로 다시 렌더링하고, 내용 문제는 사람이 판단합니다.
          </p>
          {video.qa?.report ? (
            <ul className="flex flex-col gap-1">
              {video.qa.report.items.map((i) => (
                <li key={i.key} className="flex flex-wrap gap-2">
                  <span className={`w-16 shrink-0 font-semibold ${QA_STATUS_STYLE[i.status]}`}>{QA_STATUS_LABELS[i.status]}</span>
                  <span className="w-28 shrink-0">{i.label}</span>
                  <span className="min-w-0 flex-1 text-neutral-600 dark:text-neutral-400">
                    {i.detail}
                    {i.scenes.length > 0 && ` (장면 ${i.scenes.join(", ")})`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-neutral-500">아직 검사 결과가 없습니다.</p>
          )}
          {video.qa?.report?.transcript && (
            <details className="text-xs">
              <summary className="cursor-pointer text-neutral-500">받아쓴 음성 보기</summary>
              <p className="mt-1 whitespace-pre-wrap">{video.qa.report.transcript}</p>
            </details>
          )}
          {video.status === "in_review" && <ActionButton action={runVideoQaAction.bind(null, video.id)} label="QA 다시 검사" />}
        </section>
      )}

      {video.videoKey && (video.status === "in_review" || video.status === "distributed") && (
        <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
          <h2 className="font-semibold">플랫폼에 올리기</h2>
          <p className="text-xs text-neutral-500">
            제목은 훅 + #Shorts, 설명은 대가성 문구 → &ldquo;프로필 링크 → 코드&rdquo;와 /v 주소 → 대본 전체 → 상품 목록 → 해시태그이고, 태그 20개(한글 15·영어
            5)와 표지(영상 첫 화면)를 함께 보냅니다. AI 생성 표시를 켭니다. 처음에는
            비공개로 올려 확인하세요(공개로 올리면 영상 상태가 &ldquo;배포됨&rdquo;이 되고 대본을 다시 만들 수 없습니다).
            공개 영상에는 /v 주소를 담은 댓글을 한 번 자동으로 답니다(이미 공개된 영상은 &ldquo;유튜브 정보 업데이트&rdquo;로 추가). 댓글 고정은
            API로 할 수 없어 유튜브 스튜디오에서 직접 고정하세요.
          </p>
          {video.qa?.report?.verdict === "fail" && <p className="text-xs text-red-600">QA에 실패한 영상입니다. QA 리포트를 확인한 뒤 올리세요.</p>}
          {youtube ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-neutral-500">유튜브: {youtube.accountName}</span>
              {uploaded("youtube") ? (
                uploadedButton("이미 유튜브에 올라간 영상입니다. 비공개 영상을 공개로 바꾸려면 유튜브 스튜디오에서 바꾸세요.")
              ) : (
                <>
                  <ActionButton
                    action={uploadYoutubeAction.bind(null, video.id, "private")}
                    label="유튜브에 비공개로 올리기"
                    key={`youtube-private-${uploadKey("youtube")}`}
                    pendingLabel="유튜브에 올리는 중…"
                    busy={busy("youtube")}
                    holdOnSuccess
                  />
                  <ActionButton
                    action={uploadYoutubeAction.bind(null, video.id, "public")}
                    label="유튜브에 공개로 올리기"
                    key={`youtube-public-${uploadKey("youtube")}`}
                    pendingLabel="유튜브에 올리는 중…"
                    busy={busy("youtube")}
                    holdOnSuccess
                  />
                </>
              )}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">
              <Link href="/admin/settings/channels" className="underline">채널 연결</Link>에서 유튜브를 먼저 연결하세요.
            </p>
          )}
          <p className="text-xs text-neutral-500">
            스레드는 첫 줄 대가성 문구 → 훅 → &ldquo;답글 링크&rdquo; 안내 → 해시태그(첫 태그가 주제)로 올리고(AI 생성 표시), 그 게시물에 /v 주소를 담은 답글을 답니다. 스레드에는
            비공개가 없으니, 시험으로 올렸다면 &ldquo;스레드에서 삭제&rdquo;로 지우세요.
          </p>
          {threads ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-neutral-500">스레드: @{threads.accountName}</span>
              {uploaded("threads") ? (
                uploadedButton("이미 스레드에 올라간 영상입니다. 다시 올리려면 먼저 “스레드에서 삭제”하세요.")
              ) : (
                <ActionButton
                  action={uploadThreadsAction.bind(null, video.id)}
                  label="스레드에 올리기"
                  key={`threads-${uploadKey("threads")}`}
                  pendingLabel="스레드에 올리는 중…"
                  busy={busy("threads")}
                  holdOnSuccess
                />
              )}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">
              <Link href="/admin/settings/channels" className="underline">채널 연결</Link>에서 스레드를 연결하면 스레드에도 올릴 수 있습니다.
            </p>
          )}
          <p className="text-xs text-neutral-500">
            인스타그램 릴스는 첫 줄 대가성 문구 → 훅 → &ldquo;프로필 링크 → 코드&rdquo; → 해시태그로, 표지(영상 첫 화면)와 AI 생성 표시를 함께 올리고 /v 주소를 담은
            댓글을 답니다(인스타그램은 캡션·댓글 링크가 눌리지 않음). 비공개 업로드와 API 삭제가 없어서, 지우려면 인스타그램 앱에서 지운 뒤 &ldquo;인스타그램에서
            지웠어요&rdquo;를 누르세요.
          </p>
          {instagram ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-neutral-500">인스타그램: @{instagram.accountName}</span>
              {uploaded("instagram") ? (
                uploadedButton("이미 인스타그램에 올라간 영상입니다. 다시 올리려면 인스타그램 앱에서 지운 뒤 “인스타그램에서 지웠어요”를 누르세요.")
              ) : (
                <ActionButton
                  action={uploadInstagramAction.bind(null, video.id)}
                  label="인스타그램 릴스에 올리기"
                  key={`instagram-${uploadKey("instagram")}`}
                  pendingLabel="인스타그램에 올리는 중…"
                  busy={busy("instagram")}
                  holdOnSuccess
                />
              )}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">
              <Link href="/admin/settings/channels" className="underline">채널 연결</Link>에서 인스타그램을 연결하면 릴스에도 올릴 수 있습니다.
            </p>
          )}
          <AutoRefresh active={busy("youtube") || busy("threads") || busy("instagram")} />
          {socialPosts.length > 0 && (
            <ul className="flex flex-col gap-1">
              {socialPosts.map((p) => (
                <li key={p.id} className="flex flex-wrap gap-2 text-xs">
                  <span className="w-24 shrink-0">{SOCIAL_PLATFORM_LABELS[p.platform]}</span>
                  <span className="w-14 shrink-0">{p.visibility === "private" ? "비공개" : "공개"}</span>
                  <span className="w-16 shrink-0">{SOCIAL_POST_STATUS_LABELS[p.status]}</span>
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer" className="underline">
                      {p.url}
                    </a>
                  )}
                  {p.error && <span className={p.status === "failed" ? "text-red-600" : "text-amber-600"}>{p.error}</span>}
                  {p.platform === "youtube" && p.url && p.status !== "queued" && p.status !== "uploading" && (
                    <ActionButton action={updateYoutubeAction.bind(null, p.id)} label="유튜브 정보 업데이트" />
                  )}
                  {p.platform === "threads" && p.status === "published" && <ActionButton action={deleteThreadsAction.bind(null, p.id)} label="스레드에서 삭제" />}
                  {p.platform === "instagram" && p.status === "published" && (
                    <ActionButton action={markInstagramDeletedAction.bind(null, p.id)} label="인스타그램에서 지웠어요" title="인스타그램 앱에서 지운 뒤 누르세요(기록만 바꿉니다)" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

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
                  {video.voice?.scenes[i] && `${sec(video.voice.scenes[i].startMs)}초부터 ${sec(video.voice.scenes[i].durationMs)}초 · `}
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
