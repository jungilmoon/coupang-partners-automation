import { describe, expect, it } from "vitest";
import { buildInstagramAuthUrl, exchangeInstagramCode, instagramOAuthClient } from "./instagram-oauth";

describe("Instagram connection (Unified login / Facebook Login for Business)", () => {
  it("opens the Facebook login dialog with our login configuration and state (no scope)", () => {
    const u = new URL(buildInstagramAuthUrl({ appId: "123", configId: "cfg9", redirectUri: "https://cashpick.kr/admin/settings/channels/instagram/callback", state: "s1" }));
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/dialog/oauth");
    expect(u.searchParams.get("client_id")).toBe("123");
    expect(u.searchParams.get("config_id")).toBe("cfg9");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("s1");
    expect(u.searchParams.has("scope")).toBe(false);
    expect(u.toString()).not.toContain("secret");
  });

  it("needs the app id, secret and login configuration id", () => {
    expect(instagramOAuthClient({ INSTAGRAM_APP_ID: " 1 ", INSTAGRAM_APP_SECRET: "s", INSTAGRAM_LOGIN_CONFIG_ID: "c" })).toEqual({ appId: "1", appSecret: "s", configId: "c" });
    expect(instagramOAuthClient({ INSTAGRAM_APP_ID: "1", INSTAGRAM_APP_SECRET: "s" })).toBeNull();
  });

  const fakeMeta = (accounts: string) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.startsWith("https://graph.facebook.com/v27.0/oauth/access_token?")) return Response.json({ access_token: "EAAsystem", token_type: "bearer" });
      if (url === "https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?fields=id,username") {
        return new Response(accounts, { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 404 });
    };
    return { fetch, calls };
  };

  it("exchanges the code for the system-user token (no expiry) and takes the first assigned Instagram account, keeping its id exact", async () => {
    const g = fakeMeta('{"data":[{"id":"17841400123456789","username":"cashpick.kr"},{"id":"17841400000000009","username":"other"}]}');
    const r = await exchangeInstagramCode({ appId: "123", appSecret: "sec", redirectUri: "https://cashpick.kr/cb", code: "c1" }, g.fetch);
    expect(r).toEqual({ token: "EAAsystem", userId: "17841400123456789", username: "cashpick.kr", expiresAt: null });
    expect(Object.fromEntries(new URL(g.calls[0]!.url).searchParams)).toEqual({ client_id: "123", client_secret: "sec", redirect_uri: "https://cashpick.kr/cb", code: "c1" });
    expect(new Headers(g.calls[1]!.init?.headers).get("authorization")).toBe("Bearer EAAsystem");
    expect(g.calls[1]!.url).not.toContain("EAAsystem");
  });

  it("says so in Korean when no Instagram account is assigned, or the code is refused", async () => {
    await expect(exchangeInstagramCode({ appId: "1", appSecret: "s", redirectUri: "r", code: "c" }, fakeMeta('{"data":[]}').fetch)).rejects.toThrow("연결된 인스타그램 계정이 없습니다");
    const refused = async () => Response.json({ error: { message: "Invalid verification code", code: 100 } }, { status: 400 });
    await expect(exchangeInstagramCode({ appId: "1", appSecret: "s", redirectUri: "r", code: "x" }, refused)).rejects.toThrow(/인스타그램/);
  });
});
