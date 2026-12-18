import { describe, expect, it } from "vitest";
import { buildYoutubeAuthUrl, exchangeYoutubeCode, revokeGoogleToken } from "./youtube-oauth";

describe("YouTube OAuth", () => {
  it("asks for upload, read-only and edit (force-ssl) scopes, offline access and consent, with our state", () => {
    const u = new URL(buildYoutubeAuthUrl({ clientId: "cid", redirectUri: "https://cashpick.kr/admin/settings/channels/youtube/callback", state: "s1" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl",
    );
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("state")).toBe("s1");
    expect(u.toString()).not.toContain("secret");
  });

  it("exchanges the code and reads the channel; explains a missing refresh token", async () => {
    const ok = async (url: string) =>
      url.includes("oauth2")
        ? Response.json({ access_token: "a", refresh_token: "1//r" })
        : Response.json({ items: [{ id: "UC1", snippet: { title: "캐시픽" } }] });
    expect(await exchangeYoutubeCode({ clientId: "c", clientSecret: "s", redirectUri: "r", code: "x" }, ok)).toEqual({
      refreshToken: "1//r",
      channelId: "UC1",
      channelName: "캐시픽",
    });
    const noRefresh = async () => Response.json({ access_token: "a" });
    await expect(exchangeYoutubeCode({ clientId: "c", clientSecret: "s", redirectUri: "r", code: "x" }, noRefresh)).rejects.toThrow(/갱신 토큰/);
  });

  it("revokes a token at Google with the token in the body", async () => {
    let seen: { url: string; body: string } | null = null;
    const ok = await revokeGoogleToken("1//r", async (url, init) => {
      seen = { url, body: String(init?.body) };
      return new Response(null, { status: 200 });
    });
    expect(ok).toBe(true);
    expect(seen).toEqual({ url: "https://oauth2.googleapis.com/revoke", body: "token=1%2F%2Fr" });
  });
});
