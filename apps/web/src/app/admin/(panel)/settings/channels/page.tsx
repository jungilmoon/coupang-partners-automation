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
};

export default async function ChannelsPage({ searchParams }: PageProps<"/admin/settings/channels">) {
  await requireAdmin("operator");
  await connection();
  const [accounts, sp] = await Promise.all([listSocialAccounts(getDb()), searchParams]);
  const error = typeof sp.error === "string" ? sp.error : null;
  const youtube = accounts.find((a) => a.platform === "youtube");
  const kst = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">채널 연결</h1>
      {sp.connected === "youtube" && <p className="rounded bg-green-50 p-3 text-sm text-green-800">유튜브 채널을 연결했습니다.</p>}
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
      <p className="text-xs text-neutral-500">스레드와 인스타그램 릴스는 다음 단계(13-2, 13-3)에서 붙습니다. 틱톡과 네이버 클립은 업로드 키트(13-4)로 직접 올립니다.</p>
    </div>
  );
}
