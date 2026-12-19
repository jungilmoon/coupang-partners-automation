// Step 13-3: Instagram connection through "API setup with Unified login" (Facebook Login for
// Business; new Meta apps cannot use "Instagram API with Instagram login"). The login
// configuration (config_id) carries the permissions; the code is exchanged server-side for a
// Business Integration System User token that does not expire, so there is no refresh flow. No
// Facebook Page is needed. The app secret and token never reach the browser.
export const INSTAGRAM_STATE_COOKIE = "ig_oauth_state";
export const INSTAGRAM_CALLBACK_PATH = "/admin/settings/channels/instagram/callback";
export const META_GRAPH_VERSION = "v27.0";

/** INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET are the Facebook app's (Settings > Basic); the config id is not secret. */
export function instagramOAuthClient(env: Record<string, string | undefined> = process.env) {
  const appId = env.INSTAGRAM_APP_ID?.trim();
  const appSecret = env.INSTAGRAM_APP_SECRET?.trim();
  const configId = env.INSTAGRAM_LOGIN_CONFIG_ID?.trim();
  return appId && appSecret && configId ? { appId, appSecret, configId } : null;
}

export function buildInstagramAuthUrl({ appId, configId, redirectUri, state }: { appId: string; configId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({ client_id: appId, config_id: configId, redirect_uri: redirectUri, response_type: "code", state });
  return `https://www.facebook.com/dialog/oauth?${q}`;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Code → system-user token (no expiry) → the Instagram account assigned to it. */
export async function exchangeInstagramCode(
  { appId, appSecret, redirectUri, code }: { appId: string; appSecret: string; redirectUri: string; code: string },
  fetch: Fetch = globalThis.fetch,
): Promise<{ token: string; userId: string; username: string; expiresAt: null }> {
  // The secret goes in the query here (Meta's documented GET); this runs on the server only.
  const res = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code })}`,
  );
  const t = (await res.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string } };
  if (!res.ok || !t.access_token) throw new Error(`인스타그램 로그인 처리에 실패했습니다(${t.error?.message?.slice(0, 100) ?? res.status}).`);

  const acc = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/me/assigned_instagram_accounts?fields=id,username`, {
    headers: { authorization: `Bearer ${t.access_token}` },
  });
  const raw = await acc.text();
  const list = (() => {
    try {
      return JSON.parse(raw) as { data?: { username?: string }[]; error?: { message?: string } };
    } catch {
      return {};
    }
  })();
  // Instagram ids can be longer than JavaScript numbers keep exactly: read the first one's digits from the text.
  const userId = /"id"\s*:\s*"?(\d+)/.exec(raw)?.[1];
  const first = list.data?.[0];
  if (!acc.ok) throw new Error(`인스타그램 계정을 읽지 못했습니다(${list.error?.message?.slice(0, 100) ?? acc.status}).`);
  if (!first || !userId) throw new Error("연결된 인스타그램 계정이 없습니다.");
  return { token: t.access_token, userId, username: first.username ?? userId, expiresAt: null };
}
