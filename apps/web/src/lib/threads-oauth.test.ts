import { describe, expect, it } from "vitest";
import { buildThreadsAuthUrl, exchangeThreadsCode, threadsOAuthClient } from "./threads-oauth";

const NOW = new Date("2026-12-19T09:00:00Z");

describe("Threads OAuth", () => {
  it("asks for the four permissions with our state", () => {
    const u = new URL(buildThreadsAuthUrl({ appId: "123", redirectUri: "https://cashpick.kr/admin/settings/channels/threads/callback", state: "s1" }));
    expect(u.origin + u.pathname).toBe("https://threads.com/oauth/authorize");
    expect(u.searchParams.get("scope")).toBe("threads_basic,threads_content_publish,threads_manage_replies,threads_delete,threads_manage_insights");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("123");
    expect(u.searchParams.get("state")).toBe("s1");
    expect(u.toString()).not.toContain("secret");
  });

  it("reads the app id and secret from the environment", () => {
    expect(threadsOAuthClient({ THREADS_APP_ID: " 1 ", THREADS_APP_SECRET: "s" })).toEqual({ appId: "1", appSecret: "s" });
    expect(threadsOAuthClient({ THREADS_APP_ID: "1" })).toBeNull();
  });

  it("exchanges the code, swaps for the 60-day token and reads the username, keeping the long user id exact", async () => {
    const calls: { url: string; body?: string }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url === "https://graph.threads.com/oauth/access_token") {
        // A user id longer than JavaScript numbers keep exactly.
        return new Response('{"access_token":"THAAshort","user_id":17841400123456789}', { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.startsWith("https://graph.threads.com/access_token?")) return Response.json({ access_token: "THAAlong", token_type: "bearer", expires_in: 5183944 });
      if (url.startsWith("https://graph.threads.com/v1.0/17841400123456789?fields=id,username")) return Response.json({ id: "17841400123456789", username: "cashpick.kr" });
      return new Response("{}", { status: 404 });
    };
    const r = await exchangeThreadsCode({ appId: "123", appSecret: "sec", redirectUri: "https://cashpick.kr/cb", code: "c1", now: NOW }, fetch);
    expect(r).toEqual({ token: "THAAlong", userId: "17841400123456789", username: "cashpick.kr", expiresAt: new Date(NOW.getTime() + 5183944 * 1000) });
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({ client_id: "123", client_secret: "sec", code: "c1", grant_type: "authorization_code", redirect_uri: "https://cashpick.kr/cb" });
    expect(new URL(calls[1]!.url).searchParams.get("grant_type")).toBe("th_exchange_token");
  });

  it("explains a refused code in Korean", async () => {
    const fetch = async () => Response.json({ error: { message: "Invalid code", code: 100 } }, { status: 400 });
    await expect(exchangeThreadsCode({ appId: "1", appSecret: "s", redirectUri: "r", code: "x", now: NOW }, fetch)).rejects.toThrow(/스레드/);
  });
});
