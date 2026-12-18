// Step 13-1: starts connecting the CashPick YouTube channel (operator only).
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { siteUrl } from "@/lib/site";
import { YOUTUBE_CALLBACK_PATH, YOUTUBE_STATE_COOKIE, buildYoutubeAuthUrl, googleOAuthClient } from "@/lib/youtube-oauth";

export async function GET() {
  await requireAdmin("operator");
  const client = googleOAuthClient();
  if (!client) return Response.redirect(new URL("/admin/settings/channels?error=youtube-config", siteUrl()), 303);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(YOUTUBE_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/admin/settings/channels/youtube",
    maxAge: 600,
  });
  return Response.redirect(buildYoutubeAuthUrl({ clientId: client.clientId, redirectUri: `${siteUrl()}${YOUTUBE_CALLBACK_PATH}`, state }), 303);
}
