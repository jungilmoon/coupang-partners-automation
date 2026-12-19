// Step 13-3: starts connecting the CashPick Instagram account through Facebook Login for Business
// (the login configuration carries the permissions; operator only).
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { siteUrl } from "@/lib/site";
import { INSTAGRAM_CALLBACK_PATH, INSTAGRAM_STATE_COOKIE, buildInstagramAuthUrl, instagramOAuthClient } from "@/lib/instagram-oauth";

export async function GET() {
  await requireAdmin("operator");
  const client = instagramOAuthClient();
  if (!client) return Response.redirect(new URL("/admin/settings/channels?error=instagram-config", siteUrl()), 303);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(INSTAGRAM_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/admin/settings/channels/instagram",
    maxAge: 600,
  });
  return Response.redirect(buildInstagramAuthUrl({ appId: client.appId, configId: client.configId, redirectUri: `${siteUrl()}${INSTAGRAM_CALLBACK_PATH}`, state }), 303);
}
