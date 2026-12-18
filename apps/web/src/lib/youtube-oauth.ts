// Step 13-1: Google OAuth for the CashPick YouTube channel (server only). The admin starts it from
// /admin/settings/channels; the callback exchanges the code for a refresh token and the channel
// name. The client secret and tokens never reach the browser or a URL we log.
/**
 * upload: videos.insert and thumbnails.set; readonly: channel name and processing status;
 * force-ssl: videos.update (title, description, tags of an uploaded video) — without it YouTube
 * answers "insufficient authentication scopes" (seen on 9TJ, 2026-12-19).
 */
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl",
];
export const YOUTUBE_STATE_COOKIE = "yt_oauth_state";
export const YOUTUBE_CALLBACK_PATH = "/admin/settings/channels/youtube/callback";

export function googleOAuthClient(env: Record<string, string | undefined> = process.env) {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Offline access and a forced consent screen, so Google always returns a refresh token. */
export function buildYoutubeAuthUrl({ clientId, redirectUri, state }: { clientId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Code → refresh token → the channel it belongs to. */
export async function exchangeYoutubeCode(
  { clientId, clientSecret, redirectUri, code }: { clientId: string; clientSecret: string; redirectUri: string; code: string },
  fetch: Fetch = globalThis.fetch,
): Promise<{ refreshToken: string; channelId: string; channelName: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }).toString(),
  });
  const t = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string };
  if (!res.ok || !t.access_token) throw new Error(`Google 로그인 처리에 실패했습니다(${t.error ?? res.status}).`);
  if (!t.refresh_token) throw new Error("Google이 갱신 토큰을 주지 않았습니다. Google 계정의 '타사 앱 연결'에서 CashPick Uploader를 지운 뒤 다시 연결하세요.");
  const ch = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
    headers: { authorization: `Bearer ${t.access_token}` },
  });
  const j = (await ch.json().catch(() => ({}))) as { items?: { id: string; snippet?: { title?: string } }[] };
  const item = j.items?.[0];
  if (!ch.ok || !item) throw new Error("선택한 Google 계정에 유튜브 채널이 없습니다. 캐시픽 채널을 고르고 다시 연결하세요.");
  return { refreshToken: t.refresh_token, channelId: item.id, channelName: item.snippet?.title ?? item.id };
}

/** Revokes the refresh token at Google (token in the body, never the URL). Best effort. */
export async function revokeGoogleToken(token: string, fetch: Fetch = globalThis.fetch): Promise<boolean> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}
