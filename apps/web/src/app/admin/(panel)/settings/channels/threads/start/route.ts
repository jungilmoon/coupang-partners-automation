// Step 13-2: starts connecting the CashPick Threads account (operator only).
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { siteUrl } from "@/lib/site";
import { THREADS_CALLBACK_PATH, THREADS_STATE_COOKIE, buildThreadsAuthUrl, threadsOAuthClient } from "@/lib/threads-oauth";

export async function GET() {
  await requireAdmin("operator");
  const client = threadsOAuthClient();
  if (!client) return Response.redirect(new URL("/admin/settings/channels?error=threads-config", siteUrl()), 303);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(THREADS_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/admin/settings/channels/threads",
    maxAge: 600,
  });
  return Response.redirect(buildThreadsAuthUrl({ appId: client.appId, redirectUri: `${siteUrl()}${THREADS_CALLBACK_PATH}`, state }), 303);
}
