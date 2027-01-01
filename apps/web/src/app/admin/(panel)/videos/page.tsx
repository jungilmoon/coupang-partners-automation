import { AD_CLIP_PROVIDERS, NEW_VIDEO_STYLES, VIDEO_STYLE_LABELS, adClipConfig, agreementRate, budgetStatus, isScriptRewritable, listAdminVideos, listHeldVideos, listVideoCandidatePosts } from "@repo/content";
import { VIDEO_STATUS_LABELS, getAutomation, getVideoStyleSetting, uploadAutomationState } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { setAllAutoUploadAction, setDefaultVideoStyleAction, setInstagramAutoUploadAction, setThreadsAutoUploadAction, setVideoAutoCreateAction, setYoutubeAutoUploadAction } from "../actions";
import { ActionButton } from "../action-button";
import { AgreementNote } from "../agreement-note";
import { AutomationSwitch } from "../automation-switch";
import { BudgetPanel } from "../budget-panel";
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

/** A rendered video waits for a person ("검수 대기"); the list shows it as finished with its QA verdict. */
const QA_LABELS = { pass: "QA 통과", fail: "QA 실패", incomplete: "QA 일부 확인 못함" } as const;
const QA_BADGE = {
  pass: "bg-green-100 text-green-800",
  fail: "bg-red-100 text-red-800",
  incomplete: "bg-amber-100 text-amber-800",
} as const;

export default async function VideosPage() {
  await requireAdmin("operator");
  await connection();
  const db = getDb();
  const [held, videos, candidates, automation, agreement, budget, style] = await Promise.all([
    listHeldVideos(db),
    listAdminVideos(db),
    listVideoCandidatePosts(db),
    getAutomation(db),
    agreementRate(db, { kind: "video" }),
    budgetStatus(db, { now: new Date() }),
    getVideoStyleSetting(db),
  ]);
  const options = candidates.map((p) => ({
    id: p.id,
    title: p.title,
    label: p.videoStatus === null ? "" : `(영상: ${VIDEO_STATUS_LABELS[p.videoStatus]})`,
    disabled: p.videoStatus !== null && !isScriptRewritable(p.videoStatus),
  }));

  const clip = adClipConfig(process.env);
  const footageReady = Boolean(process.env.PIXABAY_API_KEY?.trim() || process.env.COVERR_API_KEY?.trim());

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">숏폼 영상</h1>
      <p className="text-sm text-neutral-500">
        A안·B안은 사진이 가장 좋은 상품 하나를 골라 후킹 → 문제 → 사용 → 상품 공개 → 특징 → 비교 안내 순서의 짧은 광고로 만들고 대본은 Claude가
        씁니다(소액). 대본에는 가격과 입력에 없는 숫자를 넣지 않습니다. 대가성 문구(첫 3초)와 마지막 &ldquo;프로필 링크 → 코드&rdquo; 장면은 영상
        템플릿이 넣습니다. 음성은 Google TTS, 렌더링은 GitHub Actions, 검사는 QA(무료 한도)로 합니다.
      </p>
      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <p className="font-semibold">
          영상 방식: <span className="text-green-700 dark:text-green-400">{VIDEO_STYLE_LABELS[style]}</span>
        </p>
        <p className="text-xs text-neutral-500">
          골라 두면 자동 생성도 계속 이 방식으로 만듭니다. A안은 배경을 지운 상품 사진과 대본에 맞는 상황 화면으로 만듭니다. 대본을 먼저 쓰고 장면마다 맞는 무료 실사 영상을
          Pixabay·Coverr와 보관함에서 찾습니다. 맞는 영상이 없으면 Pixabay의 실제 사진을 움직이는 화면으로 만들고, 그것도 없으면 상품 화면을 넣습니다. 한 번 쓴 영상도 대본에 잘 맞으면 다시 씁니다. B안은 핵심 사용 장면 하나를 유료 AI 영상으로 바꿉니다. B안을 만들 수 없으면 A안으로 만듭니다. 예전 모션 그래픽 방식으로는 만들지 않습니다. 무료 한도가 차면 3시간마다 저절로 다시 시도합니다.
        </p>
        <Link href="/admin/videos/library" className="w-fit underline">
          자료 영상 보관함
        </Link>
        {!footageReady && (
          <p className="text-xs text-amber-700 dark:text-amber-400">무료 영상 사이트 키(PIXABAY_API_KEY, COVERR_API_KEY)가 없어서 보관함의 영상만 씁니다.</p>
        )}
        <p className="text-xs text-neutral-500">
          {clip
            ? `B안에 연결된 영상 API: ${AD_CLIP_PROVIDERS[clip.provider]}(유료, 하루 3회까지)`
            : "B안에 연결된 영상 API가 없습니다. 골라도 A안으로 만들어집니다(AD_CLIP_PROVIDER와 AD_CLIP_API_KEY를 넣으면 켜집니다)."}
        </p>
        <div className="flex flex-wrap gap-2">
          {NEW_VIDEO_STYLES.map((s) => (
            <ActionButton key={s} action={setDefaultVideoStyleAction.bind(null, s)} label={s === style ? `✓ ${VIDEO_STYLE_LABELS[s]}` : VIDEO_STYLE_LABELS[s]} disabled={s === style} />
          ))}
        </div>
      </section>
      <AutomationSwitch
        title="영상 자동 생성"
        on={automation.videoAutoCreate}
        description="켜면 글이 발행될 때 대본 → 음성 → 렌더링 → QA 검사를 이어서 실행해 '완성' 영상과 QA 리포트를 만듭니다. 켜져 있으면 손으로 누른 대본·음성도 다음 단계로 이어집니다. 중간에 실패하면 그 단계에서 멈추고 텔레그램으로 알립니다. 플랫폼 업로드는 하지 않습니다."
        turnOn={setVideoAutoCreateAction.bind(null, true)}
        turnOff={setVideoAutoCreateAction.bind(null, false)}
      />
      <AutomationSwitch
        title="전체 자동 업로드"
        on={uploadAutomationState(automation) === "all"}
        partial={uploadAutomationState(automation) === "some"}
        description="유튜브·스레드·인스타그램 자동 업로드를 한 번에 켜고 끕니다. 켜면 QA를 통과한 영상이 세 곳에 공개로 올라갑니다. 아래에서 플랫폼별로 따로 바꿀 수도 있습니다. 틱톡·네이버 클립은 자동 업로드가 없어 '배포' 화면의 업로드 키트로 올립니다."
        turnOn={setAllAutoUploadAction.bind(null, true)}
        turnOff={setAllAutoUploadAction.bind(null, false)}
        note={
          <>
            <AgreementNote rate={agreement.rate} n={agreement.n} what="QA 판정과 사람 판정" />
            <p className="text-xs text-neutral-500">켜져 있으면 QA를 통과한 영상을 모두 올립니다. 하루 한도 80%가 넘으면 그날은 자동 업로드를 멈춥니다.</p>
          </>
        }
      />
      <BudgetPanel status={budget} />
      <AutomationSwitch
        title="유튜브 쇼츠 자동 업로드"
        on={automation.youtubeAutoUpload}
        description="켜면 QA를 통과한 영상을 유튜브에 공개로 바로 올립니다(설명·태그 20개·표지 포함). QA 실패나 일부 확인 못함 영상은 올리지 않고 텔레그램으로 확인을 요청합니다. 이미 공개로 올라간 영상은 다시 올리지 않고, 하루 10회까지입니다."
        turnOn={setYoutubeAutoUploadAction.bind(null, true)}
        turnOff={setYoutubeAutoUploadAction.bind(null, false)}
      />
      <AutomationSwitch
        title="스레드 자동 업로드"
        on={automation.threadsAutoUpload}
        description="켜면 QA를 통과한 영상을 스레드에 올리고, 그 게시물에 /v 링크 답글을 답니다(스레드는 글 속 링크가 눌립니다). QA 실패나 일부 확인 못함 영상은 올리지 않고 텔레그램으로 확인을 요청합니다. 이미 올라간 영상은 다시 올리지 않고, 하루 10회까지입니다."
        turnOn={setThreadsAutoUploadAction.bind(null, true)}
        turnOff={setThreadsAutoUploadAction.bind(null, false)}
      />
      <AutomationSwitch
        title="인스타그램 릴스 자동 업로드"
        on={automation.instagramAutoUpload}
        description="켜면 QA를 통과한 영상을 인스타그램 릴스로 올리고(표지 포함), /v 주소를 담은 댓글을 답니다. 인스타그램은 캡션·댓글 링크가 눌리지 않아 프로필 링크로 보냅니다. QA 실패나 일부 확인 못함 영상은 올리지 않고 텔레그램으로 확인을 요청합니다. 이미 올라갔거나 삭제됨으로 표시한 영상은 다시 올리지 않고, 하루 10회까지입니다."
        turnOn={setInstagramAutoUploadAction.bind(null, true)}
        turnOff={setInstagramAutoUploadAction.bind(null, false)}
      />

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">대본 만들기</h2>
        <p className="text-sm text-neutral-500">
          글 하나에 영상 하나입니다. 대본 단계, 실패, 완성(검수 대기) 영상은 다시 만들면 대본을 덮어씁니다(코드는 그대로, 음성과 QA는 지워지고 예전 영상은 새로 렌더링할 때까지 남음). 렌더링 중이거나 배포된 영상은 다시 만들 수 없습니다.
        </p>
        <GenerateScriptForm posts={options} defaultStyle={style} />
      </section>

      <table className="table-admin">
        <thead>
          <tr>
            <th>번호 · 코드</th>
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
                  {v.id} · {v.code}
                </Link>
              </td>
              <td>{v.postTitle}</td>
              <td>
                {v.status === "in_review" ? (
                  <span className={`badge ${v.qaVerdict ? QA_BADGE[v.qaVerdict] : STATUS_BADGE.in_review}`}>
                    완성 · {v.qaVerdict ? QA_LABELS[v.qaVerdict] : "QA 전"}
                  </span>
                ) : (
                  <span className={`badge ${STATUS_BADGE[v.status]}`}>{VIDEO_STATUS_LABELS[v.status]}</span>
                )}
                {held.some((h) => h.video.id === v.id) && <p className="mt-1 text-xs text-neutral-500">업로드 차례 {held.findIndex((h) => h.video.id === v.id) + 1}번째 (그날 영상 3개가 올라간 뒤 하루 한 편)</p>}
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
