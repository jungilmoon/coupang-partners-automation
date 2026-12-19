// Step 13-3: Facebook Login for Business sends the operator back here. The state must match the
// cookie we set; the system-user token (no expiry) is stored encrypted (SOCIAL_TOKEN_KEY) and never shown.
import { saveSocialAccount, socialTokenKeyFromEnv } from "@repo/content";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import { INSTAGRAM_CALLBACK_PATH, INSTAGRAM_STATE_COOKIE, exchangeInstagramCode, instagramOAuthClient } from "@/lib/instagram-oauth";

const back = (query: string) => Response.redirect(new URL(`/admin/settings/channels?${query}`, siteUrl()), 303);
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: NextRequest) {
  await requireAdmin("operator");
  const jar = await cookies();
  const expected = jar.get(INSTAGRAM_STATE_COOKIE)?.value ?? "";
  jar.delete({ name: INSTAGRAM_STATE_COOKIE, path: "/admin/settings/channels/instagram" });
  const q = request.nextUrl.searchParams;
  if (!same(q.get("state") ?? "", expected)) return back("error=instagram-state");
  if (q.get("error")) return back("error=instagram-denied");
  // A trailing "#_" is never part of a code (Meta adds it in some flows).
  const code = q.get("code")?.replace(/#_$/, "");
  const client = instagramOAuthClient();
  let key: Buffer | null;
  try {
    key = socialTokenKeyFromEnv(process.env);
  } catch {
    key = null;
  }
  if (!code || !client || !key) return back("error=instagram-config");
  try {
    const now = new Date();
    const { token, userId, username, expiresAt } = await exchangeInstagramCode({ appId: client.appId, appSecret: client.appSecret, redirectUri: `${siteUrl()}${INSTAGRAM_CALLBACK_PATH}`, code });
    await saveSocialAccount(getDb(), { platform: "instagram", externalId: userId, accountName: username, token, expiresAt, key, now });
  } catch (e) {
    // Details stay in the server log (never in the URL).
    console.error("[instagram-oauth] connect failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return back("error=instagram-exchange");
  }
  return back("connected=instagram");
}
