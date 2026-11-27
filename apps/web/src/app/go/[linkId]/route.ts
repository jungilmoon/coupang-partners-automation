// Outbound link: the ONLY path from this site to Coupang, and only when a reader clicks a product
// link. Records the click (no IP, no user agent stored) and answers 302. Never linked with
// prefetching, never triggered on page load (Coupang "hijack ad" rule).
import { isBotUserAgent, recordClick, resolveOutlink } from "@repo/content";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db";

const NO_INDEX = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" };

export async function GET(request: NextRequest, ctx: RouteContext<"/go/[linkId]">) {
  const linkId = Number.parseInt((await ctx.params).linkId, 10);
  if (!Number.isInteger(linkId) || linkId <= 0) return new Response("Not found", { status: 404, headers: NO_INDEX });

  const mock = process.env.COUPANG_MOCK !== "false";
  const db = getDb();
  const target = await resolveOutlink(db, linkId, { mock });
  if (!target) return new Response("Not found", { status: 404, headers: NO_INDEX });

  // The user agent is only used to skip crawler hits; it is never stored.
  if (!isBotUserAgent(request.headers.get("user-agent"))) {
    const p = Number.parseInt(request.nextUrl.searchParams.get("p") ?? "", 10);
    await recordClick(db, {
      linkId,
      postId: Number.isInteger(p) ? p : null,
      referrer: request.headers.get("referer"),
    });
  }
  return new Response(null, { status: 302, headers: { ...NO_INDEX, Location: target.url } });
}

/** HEAD (link checkers, previews) answers like GET but is never counted as a click. */
export async function HEAD(_request: NextRequest, ctx: RouteContext<"/go/[linkId]">) {
  const linkId = Number.parseInt((await ctx.params).linkId, 10);
  const target = Number.isInteger(linkId) && linkId > 0
    ? await resolveOutlink(getDb(), linkId, { mock: process.env.COUPANG_MOCK !== "false" })
    : null;
  if (!target) return new Response(null, { status: 404, headers: NO_INDEX });
  return new Response(null, { status: 302, headers: { ...NO_INDEX, Location: target.url } });
}
