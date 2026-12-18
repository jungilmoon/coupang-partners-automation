// Step 13-1: YouTube upload client (fake fetch only). Token refresh, resumable upload with the
// AI label and privacy, the thumbnail, and Korean error reasons. The token never enters a URL.
import { describe, expect, it, vi } from "vitest";
import { YoutubeError, createYoutubeUploader, describeYoutubeError } from "./youtube";

const CLIENT = { clientId: "cid.apps.googleusercontent.com", clientSecret: "secret-xyz", refreshToken: "1//refresh-abc" };

function fakeGoogle() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "ya29.access", expires_in: 3599 });
    if (url.includes("/upload/youtube/v3/videos?")) return new Response(null, { status: 200, headers: { location: "https://upload.example/session-1" } });
    if (url === "https://upload.example/session-1") return Response.json({ id: "abc123", status: { privacyStatus: "private" } });
    if (url.includes("/thumbnails/set")) return Response.json({ items: [] });
    return new Response("not found", { status: 404 });
  });
  return { fetch, calls };
}

describe("YouTube client", () => {
  it("refreshes the access token, uploads resumably as private with the AI label, and returns the Shorts URL", async () => {
    const g = fakeGoogle();
    const yt = createYoutubeUploader({ ...CLIENT, fetch: g.fetch });
    const r = await yt.upload({ video: Buffer.alloc(10), title: "제목 #Shorts", description: "설명", privacy: "private" });
    expect(r).toEqual({ id: "abc123", url: "https://www.youtube.com/shorts/abc123" });

    const token = g.calls[0]!;
    expect(String(token.init?.body)).toContain("grant_type=refresh_token");
    expect(String(token.init?.body)).toContain("refresh_token=1%2F%2Frefresh-abc");
    for (const c of g.calls) expect(c.url).not.toMatch(/refresh-abc|ya29|secret-xyz/);

    const start = g.calls[1]!;
    expect(start.url).toBe("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus");
    const headers = start.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer ya29.access");
    expect(headers["x-upload-content-type"]).toBe("video/mp4");
    expect(headers["x-upload-content-length"]).toBe("10");
    const meta = JSON.parse(String(start.init?.body));
    expect(meta.snippet).toMatchObject({ title: "제목 #Shorts", description: "설명", categoryId: "26", defaultLanguage: "ko" });
    expect(meta.status).toEqual({ privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });

    expect(g.calls[2]!.init?.method).toBe("PUT");
  });

  it("sets the cover as the thumbnail", async () => {
    const g = fakeGoogle();
    const yt = createYoutubeUploader({ ...CLIENT, fetch: g.fetch });
    await yt.setThumbnail("abc123", Buffer.from([0xff, 0xd8]));
    const call = g.calls.find((c) => c.url.includes("/thumbnails/set"))!;
    expect(call.url).toBe("https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=abc123");
    expect((call.init?.headers as Record<string, string>)["content-type"]).toBe("image/jpeg");
  });

  it("explains failures in Korean without secrets", async () => {
    const revoked = createYoutubeUploader({
      ...CLIENT,
      fetch: async () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }),
    });
    const e1 = await revoked.upload({ video: Buffer.alloc(1), title: "t", description: "d", privacy: "private" }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(YoutubeError);
    expect(describeYoutubeError(e1)).toMatch(/다시 연결/);
    expect(String((e1 as Error).message)).not.toContain("refresh-abc");

    const quota = new YoutubeError(403, "quotaExceeded", "quota");
    expect(describeYoutubeError(quota)).toMatch(/할당량/);
    expect(describeYoutubeError(new YoutubeError(400, "uploadLimitExceeded", "x"))).toMatch(/업로드 한도/);
  });
});
