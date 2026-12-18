// Step 13-1: Google sends the operator back here. The state must match the cookie we set; the
// refresh token is stored encrypted (SOCIAL_TOKEN_KEY) and never shown.
import { saveSocialAccount, socialTokenKeyFromEnv } from "@repo/content";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import { YOUTUBE_CALLBACK_PATH, YOUTUBE_STATE_COOKIE, exchangeYoutubeCode, googleOAuthClient } from "@/lib/youtube-oauth";

const back = (query: string) => Response.redirect(new URL(`/admin/settings/channels?${query}`, siteUrl()), 303);
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: NextRequest) {
  await requireAdmin("operator");
  const jar = await cookies();
  const expected = jar.get(YOUTUBE_STATE_COOKIE)?.value ?? "";
  jar.delete({ name: YOUTUBE_STATE_COOKIE, path: "/admin/settings/channels/youtube" });
  const q = request.nextUrl.searchParams;
  if (!same(q.get("state") ?? "", expected)) return back("error=youtube-state");
  if (q.get("error")) return back("error=youtube-denied");
  const code = q.get("code");
  const client = googleOAuthClient();
  let key: Buffer | null;
  try {
    key = socialTokenKeyFromEnv(process.env);
  } catch {
    key = null;
  }
  if (!code || !client || !key) return back("error=youtube-config");
  try {
    const { refreshToken, channelId, channelName } = await exchangeYoutubeCode({ ...client, redirectUri: `${siteUrl()}${YOUTUBE_CALLBACK_PATH}`, code });
    await saveSocialAccount(getDb(), { platform: "youtube", externalId: channelId, accountName: channelName, token: refreshToken, expiresAt: null, key, now: new Date() });
  } catch (e) {
    // Details stay in the server log (never in the URL: logs and history keep it).
    console.error("[youtube-oauth] connect failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    const known = e instanceof Error && /갱신 토큰/.test(e.message) ? "youtube-no-refresh" : e instanceof Error && /채널이 없습니다/.test(e.message) ? "youtube-no-channel" : "youtube-exchange";
    return back(`error=${known}`);
  }
  return back("connected=youtube");
}
