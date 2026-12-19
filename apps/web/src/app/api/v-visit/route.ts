// Step 14: the /v landing beacon. Adds one to the video's visit count for today (KST). Nothing
// about the visitor is stored (no IP, user agent or cookie); crawlers and other sites' pages are
// ignored. Always answers 204 so the page never waits on it.
import { isBotUserAgent, recordVideoVisit } from "@repo/content";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";

const NO_CONTENT = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

/** The beacon comes from our own /v page; anything posted from another site is not a visit. */
function fromOurSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  // Browsers send Origin on this POST (sendBeacon and fetch alike); a request without it is not ours.
  if (!origin) return false;
  try {
    // Behind the Cloudflare tunnel the request host can be the container's, so compare with the
    // public site address too.
    const host = new URL(origin).host;
    return host === new URL(siteUrl()).host || host === request.nextUrl.host;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (isBotUserAgent(request.headers.get("user-agent")) || !fromOurSite(request)) return NO_CONTENT();
  let code = "";
  try {
    const body = JSON.parse((await request.text()).slice(0, 200)) as { code?: unknown };
    code = typeof body.code === "string" ? body.code.slice(0, 10) : "";
  } catch {
    return NO_CONTENT();
  }
  if (code) await recordVideoVisit(getDb(), { code, now: new Date() }).catch(() => false);
  return NO_CONTENT();
}
