// Step 13: connected social channels (operator only). Tokens are never shown.
import { listSocialAccounts } from "@repo/content";
import { SOCIAL_PLATFORM_LABELS } from "@repo/db";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { disconnectSocialAction } from "../../actions";
import { ActionButton } from "../../action-button";

export const metadata = { title: "채널 연결" };

const ERRORS: Record<string, string> = {
  "youtube-config": "서버에 GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, SOCIAL_TOKEN_KEY가 설정되어 있지 않습니다.",
  "youtube-state": "연결 요청이 만료되었거나 맞지 않습니다. 다시 눌러 주세요.",
  "youtube-denied": "Google에서 권한을 허용하지 않았습니다.",
  "youtube-exchange": "Google 연결을 마무리하지 못했습니다. 잠시 뒤 다시 시도하세요.",
  "youtube-no-refresh": "Google이 갱신 토큰을 주지 않았습니다. Google 계정의 '타사 앱 연결'에서 CashPick Uploader를 지운 뒤 다시 연결하세요.",
  "youtube-no-channel": "선택한 Google 계정에 유튜브 채널이 없습니다. 캐시픽 채널을 고르고 다시 연결하세요.",
  "threads-config": "서버에 THREADS_APP_ID, THREADS_APP_SECRET, SOCIAL_TOKEN_KEY가 설정되어 있지 않습니다.",
  "threads-state": "연결 요청이 만료되었거나 맞지 않습니다. 다시 눌러 주세요.",
  "threads-denied": "스레드에서 권한을 허용하지 않았습니다.",
  "instagram-config": "서버에 INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, INSTAGRAM_LOGIN_CONFIG_ID, SOCIAL_TOKEN_KEY가 설정되어 있지 않습니다.",
  "instagram-state": "연결 요청이 만료되었거나 맞지 않습니다. 다시 눌러 주세요.",
  "instagram-denied": "인스타그램에서 권한을 허용하지 않았습니다.",
  "instagram-exchange": "인스타그램 연결을 마무리하지 못했습니다. 로그인 화면에서 캐시픽 인스타그램 계정을 골랐는지, 계정이 프로페셔널(크리에이터·비즈니스)인지 확인하고 다시 시도하세요.",
  "threads-exchange": "스레드 연결을 마무리하지 못했습니다. 앱의 Threads 테스터로 등록·수락했는지 확인하고 다시 시도하세요.",
};

export default async function ChannelsPage({ searchParams }: PageProps<"/admin/settings/channels">) {
  await requireAdmin("operator");
  await connection();
  const [accounts, sp] = await Promise.all([listSocialAccounts(getDb()), searchParams]);
  const error = typeof sp.error === "string" ? sp.error : null;
  const youtube = accounts.find((a) => a.platform === "youtube");
  const threads = accounts.find((a) => a.platform === "threads");
  const instagram = accounts.find((a) => a.platform === "instagram");
  const kst = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">채널 연결</h1>
      {sp.connected === "youtube" && <p className="rounded bg-green-50 p-3 text-sm text-green-800">유튜브 채널을 연결했습니다.</p>}
      {sp.connected === "threads" && <p className="rounded bg-green-50 p-3 text-sm text-green-800">스레드 계정을 연결했습니다.</p>}
      {sp.connected === "instagram" && <p className="rounded bg-green-50 p-3 text-sm text-green-800">인스타그램 계정을 연결했습니다.</p>}
      {error && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700">
          {ERRORS[error] ?? "연결에 실패했습니다."}
        </p>
      )}
      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <h2 className="font-semibold">{SOCIAL_PLATFORM_LABELS.youtube}</h2>
        {youtube ? (
          <>
            <p>
              연결됨: <strong>{youtube.accountName}</strong> <span className="text-xs text-neutral-500">({kst(youtube.connectedAt)} 연결)</span>
            </p>
            <div className="flex gap-2">
              <a href="/admin/settings/channels/youtube/start" className="btn">
                다시 연결
              </a>
              <ActionButton action={disconnectSocialAction.bind(null, "youtube")} label="연결 끊기" />
            </div>
          </>
        ) : (
          <>
            <p className="text-neutral-500">아직 연결하지 않았습니다. Google 로그인에서 캐시픽 채널을 고르세요(&ldquo;확인되지 않은 앱&rdquo; 경고가 나오면 고급 → 계속).</p>
            <a href="/admin/settings/channels/youtube/start" className="btn-primary w-fit">
              유튜브 연결
            </a>
          </>
        )}
      </section>
      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <h2 className="font-semibold">{SOCIAL_PLATFORM_LABELS.threads}</h2>
        {threads ? (
          <>
            <p>
              연결됨: <strong>@{threads.accountName}</strong> <span className="text-xs text-neutral-500">({kst(threads.connectedAt)} 연결)</span>
            </p>
            {threads.expiresAt && (
              <p className="text-xs text-neutral-500">
                토큰 만료: {kst(threads.expiresAt)}. 만료 7일 전부터 업로드할 때 자동으로 갱신합니다. 갱신하지 못하면 텔레그램으로 알리니 다시 연결하세요.
              </p>
            )}
            <div className="flex gap-2">
              <a href="/admin/settings/channels/threads/start" className="btn">
                다시 연결
              </a>
              <ActionButton action={disconnectSocialAction.bind(null, "threads")} label="연결 끊기" />
            </div>
          </>
        ) : (
          <>
            <p className="text-neutral-500">아직 연결하지 않았습니다. Meta 앱의 Threads 테스터로 캐시픽 계정을 등록하고 스레드 앱에서 초대를 수락한 뒤 누르세요.</p>
            <a href="/admin/settings/channels/threads/start" className="btn-primary w-fit">
              스레드 연결
            </a>
          </>
        )}
      </section>
      <section className="flex flex-col gap-2 rounded border border-neutral-300 p-3 text-sm dark:border-neutral-700">
        <h2 className="font-semibold">{SOCIAL_PLATFORM_LABELS.instagram}</h2>
        {instagram ? (
          <>
            <p>
              연결됨: <strong>@{instagram.accountName}</strong> <span className="text-xs text-neutral-500">({kst(instagram.connectedAt)} 연결)</span>
            </p>
            <p className="text-xs text-neutral-500">토큰 만료: 만료 없음(Facebook 비즈니스 로그인 토큰). 연결이 취소되면 업로드가 실패하고 다시 연결하라고 알려 줍니다.</p>
            <div className="flex gap-2">
              <a href="/admin/settings/channels/instagram/start" className="btn">
                다시 연결
              </a>
              <ActionButton action={disconnectSocialAction.bind(null, "instagram")} label="연결 끊기" />
            </div>
          </>
        ) : (
          <>
            <p className="text-neutral-500">
              아직 연결하지 않았습니다. 캐시픽 인스타그램 계정을 프로페셔널(크리에이터·비즈니스)로 두고 누르세요. Facebook 비즈니스 로그인 화면에서 캐시픽 인스타그램 계정을
              골라 권한을 허용하면 됩니다(페이스북 페이지는 필요 없습니다).
            </p>
            <a href="/admin/settings/channels/instagram/start" className="btn-primary w-fit">
              인스타그램 연결
            </a>
          </>
        )}
      </section>
      <p className="text-xs text-neutral-500">틱톡과 네이버 클립은 업로드 키트(13-4)로 직접 올립니다.</p>
    </div>
  );
}
