// Step 13-2: Threads sends the operator back here. The state must match the cookie we set; the
// 60-day token is stored encrypted (SOCIAL_TOKEN_KEY) and never shown.
import { saveSocialAccount, socialTokenKeyFromEnv } from "@repo/content";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import { THREADS_CALLBACK_PATH, THREADS_STATE_COOKIE, exchangeThreadsCode, threadsOAuthClient } from "@/lib/threads-oauth";

const back = (query: string) => Response.redirect(new URL(`/admin/settings/channels?${query}`, siteUrl()), 303);
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: NextRequest) {
  await requireAdmin("operator");
  const jar = await cookies();
  const expected = jar.get(THREADS_STATE_COOKIE)?.value ?? "";
  jar.delete({ name: THREADS_STATE_COOKIE, path: "/admin/settings/channels/threads" });
  const q = request.nextUrl.searchParams;
  if (!same(q.get("state") ?? "", expected)) return back("error=threads-state");
  if (q.get("error")) return back("error=threads-denied");
  // Threads appends "#_" to the code in some clients; only the code itself is sent back.
  const code = q.get("code")?.replace(/#_$/, "");
  const client = threadsOAuthClient();
  let key: Buffer | null;
  try {
    key = socialTokenKeyFromEnv(process.env);
  } catch {
    key = null;
  }
  if (!code || !client || !key) return back("error=threads-config");
  try {
    const now = new Date();
    const { token, userId, username, expiresAt } = await exchangeThreadsCode({ ...client, redirectUri: `${siteUrl()}${THREADS_CALLBACK_PATH}`, code, now });
    await saveSocialAccount(getDb(), { platform: "threads", externalId: userId, accountName: username, token, expiresAt, key, now });
  } catch (e) {
    // Details stay in the server log (never in the URL).
    console.error("[threads-oauth] connect failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return back("error=threads-exchange");
  }
  return back("connected=threads");
}
