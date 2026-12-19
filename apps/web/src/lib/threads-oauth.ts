// Step 13-2: Threads OAuth for the CashPick account (server only). The admin starts it from
// /admin/settings/channels; the callback exchanges the code for a short-lived token, swaps it
// for the 60-day token and reads the username. The app secret and tokens never reach the browser.
/**
 * basic: every call and the username; content_publish: the video post; manage_replies: our link
 * reply; delete: taking a post down again (Threads has no private mode).
 */
export const THREADS_SCOPES = ["threads_basic", "threads_content_publish", "threads_manage_replies", "threads_delete", "threads_manage_insights"];
export const THREADS_STATE_COOKIE = "th_oauth_state";
export const THREADS_CALLBACK_PATH = "/admin/settings/channels/threads/callback";

export function threadsOAuthClient(env: Record<string, string | undefined> = process.env) {
  const appId = env.THREADS_APP_ID?.trim();
  const appSecret = env.THREADS_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
}

export function buildThreadsAuthUrl({ appId, redirectUri, state }: { appId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, scope: THREADS_SCOPES.join(","), response_type: "code", state });
  return `https://threads.com/oauth/authorize?${q}`;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Code → short-lived token → 60-day token → the account's username. */
export async function exchangeThreadsCode(
  { appId, appSecret, redirectUri, code, now = new Date() }: { appId: string; appSecret: string; redirectUri: string; code: string; now?: Date },
  fetch: Fetch = globalThis.fetch,
): Promise<{ token: string; userId: string; username: string; expiresAt: Date }> {
  const res = await fetch("https://graph.threads.com/oauth/access_token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: appId, client_secret: appSecret, code, grant_type: "authorization_code", redirect_uri: redirectUri }).toString(),
  });
  const raw = await res.text();
  const short = (() => {
    try {
      return JSON.parse(raw) as { access_token?: string; error?: { message?: string } };
    } catch {
      return {};
    }
  })();
  // user_id is a JSON number longer than JavaScript keeps exactly: read its digits from the text.
  const userId = /"user_id"\s*:\s*"?(\d+)/.exec(raw)?.[1];
  if (!res.ok || !short.access_token || !userId) throw new Error(`스레드 로그인 처리에 실패했습니다(${short.error?.message?.slice(0, 100) ?? res.status}).`);

  // The secret has to go in the query here (Threads' documented GET); this runs on the server only.
  const longRes = await fetch(
    `https://graph.threads.com/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: appSecret, access_token: short.access_token })}`,
  );
  const long = (await longRes.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!longRes.ok || !long.access_token) throw new Error(`스레드 장기 토큰을 받지 못했습니다(${longRes.status}).`);

  const me = await fetch(`https://graph.threads.com/v1.0/${userId}?fields=id,username`, { headers: { authorization: `Bearer ${long.access_token}` } });
  const profile = (await me.json().catch(() => ({}))) as { username?: string };
  return {
    token: long.access_token,
    userId,
    username: profile.username ?? userId,
    expiresAt: new Date(now.getTime() + (long.expires_in ?? 60 * 24 * 3600) * 1000),
  };
}
