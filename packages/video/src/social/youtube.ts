// Step 13-1: YouTube Shorts upload (YouTube Data API v3, OAuth refresh token of the CashPick
// channel). Resumable upload with the AI label (containsSyntheticMedia) and the privacy chosen by
// the admin (private in test mode). The tokens go in the request body or headers only.
import { StatsPermissionError, statNumber, type PostStats } from "./stats";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class YoutubeError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "YoutubeError";
  }
}

/** Korean reason for the admin, jobs and alerts. */
export function describeYoutubeError(e: unknown): string {
  if (!(e instanceof YoutubeError)) return e instanceof Error ? e.message : String(e);
  if (e.reason === "invalid_grant" || e.status === 401) return "유튜브 연결이 끊겼습니다. 채널 설정에서 유튜브를 다시 연결하세요.";
  if (/insufficient authentication scopes/i.test(e.message) || e.reason === "insufficientPermissions") {
    return "유튜브 권한이 부족합니다. 채널 설정에서 유튜브를 다시 연결해 새 권한(동영상 수정)을 허용하세요.";
  }
  if (e.reason === "quotaExceeded") return "YouTube API 하루 할당량을 다 썼습니다. 내일(태평양 시간 자정 이후) 다시 올리세요.";
  if (e.reason === "uploadLimitExceeded") return "유튜브 채널의 하루 업로드 한도에 걸렸습니다. 내일 다시 올리세요.";
  if (e.reason === "forbidden" || e.status === 403) return `유튜브가 업로드를 거부했습니다(권한 또는 채널 상태 확인): ${e.message}`;
  return `유튜브 오류입니다: ${e.message}`;
}

async function failure(res: Response, secrets: string[]): Promise<YoutubeError> {
  const body = (await res.json().catch(() => ({}))) as {
    error?: string | { message?: string; errors?: { reason?: string }[] };
    error_description?: string;
  };
  let reason = "unknown";
  let message = `HTTP ${res.status}`;
  if (typeof body.error === "string") {
    reason = body.error;
    message = body.error_description ?? body.error;
  } else if (body.error) {
    reason = body.error.errors?.[0]?.reason ?? "unknown";
    message = body.error.message ?? message;
  }
  for (const s of secrets) if (s) message = message.split(s).join("[redacted]");
  return new YoutubeError(res.status, reason, message.slice(0, 300));
}

export interface YoutubeText {
  title: string;
  description: string;
  tags: string[];
}

export interface YoutubeUploader {
  upload(input: YoutubeText & { video: Buffer; privacy: "private" | "public" }): Promise<{ id: string; url: string }>;
  /** Polls processingDetails until it is no longer "processing" (or the wait runs out). */
  waitForProcessing(videoId: string, opts?: { maxWaitMs?: number; intervalMs?: number; beforeCall?: () => Promise<void> }): Promise<string>;
  setThumbnail(videoId: string, image: Buffer): Promise<void>;
  /** Replaces the title, description and tags of an uploaded video (videos.update, 50 quota units). */
  update(videoId: string, text: YoutubeText): Promise<void>;
  /** Posts a top-level comment as the channel (commentThreads.insert, 50 quota units); returns its id. */
  comment(videoId: string, text: string): Promise<string>;
  /** Step 14: view/like/comment counts of our videos (videos.list statistics, 50 ids a call, 1 unit). */
  statistics(videoIds: string[]): Promise<Map<string, PostStats>>;
}

export function createYoutubeUploader({
  clientId,
  clientSecret,
  refreshToken,
  fetch = globalThis.fetch,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
}: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<void>;
}): YoutubeUploader {
  // 26 = Howto & Style.
  const snippetOf = ({ title, description, tags }: YoutubeText) => ({ title, description, tags, categoryId: "26", defaultLanguage: "ko", defaultAudioLanguage: "ko" });
  let cached: { token: string; until: number } | null = null;
  const secrets = () => [clientSecret, refreshToken, cached?.token ?? ""];

  async function accessToken(): Promise<string> {
    if (cached && cached.until > Date.now() + 60_000) return cached.token;
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }).toString(),
    });
    if (!res.ok) throw await failure(res, secrets());
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new YoutubeError(res.status, "no_token", "Google returned no access token");
    cached = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return cached.token;
  }

  return {
    async upload({ video, title, description, tags, privacy }) {
      const token = await accessToken();
      const start = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/videos?${new URLSearchParams({ uploadType: "resumable", part: "snippet,status" })}`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-type": "video/mp4",
            "x-upload-content-length": String(video.length),
          },
          body: JSON.stringify({
            snippet: snippetOf({ title, description, tags }),
            status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
          }),
        },
      );
      if (!start.ok) throw await failure(start, secrets());
      const session = start.headers.get("location");
      if (!session) throw new YoutubeError(start.status, "no_session", "YouTube returned no upload session");
      const put = await fetch(session, { method: "PUT", headers: { "content-type": "video/mp4" }, body: new Uint8Array(video) });
      if (!put.ok) throw await failure(put, secrets());
      const j = (await put.json()) as { id?: string };
      if (!j.id) throw new YoutubeError(put.status, "no_id", "YouTube returned no video id");
      return { id: j.id, url: `https://www.youtube.com/shorts/${j.id}` };
    },
    async waitForProcessing(videoId, { maxWaitMs = 300_000, intervalMs = 15_000, beforeCall } = {}) {
      let waited = 0;
      for (;;) {
        // Each check is a videos.list call (1 quota unit): the caller records it first.
        await beforeCall?.();
        const token = await accessToken();
        const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=processingDetails&${new URLSearchParams({ id: videoId })}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw await failure(res, secrets());
        const j = (await res.json()) as { items?: { processingDetails?: { processingStatus?: string } }[] };
        const status = j.items?.[0]?.processingDetails?.processingStatus ?? "unknown";
        if (status !== "processing" || waited + intervalMs > maxWaitMs) return status;
        await sleep(intervalMs);
        waited += intervalMs;
      }
    },
    async update(videoId, text) {
      const token = await accessToken();
      const res = await fetch("https://www.googleapis.com/youtube/v3/videos?part=snippet", {
        method: "PUT",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ id: videoId, snippet: snippetOf(text) }),
      });
      if (!res.ok) throw await failure(res, secrets());
    },
    async comment(videoId, text) {
      const token = await accessToken();
      const res = await fetch("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } } }),
      });
      if (!res.ok) throw await failure(res, secrets());
      const j = (await res.json()) as { id?: string };
      if (!j.id) throw new YoutubeError(res.status, "no_id", "YouTube returned no comment id");
      return j.id;
    },
    async statistics(videoIds) {
      const out = new Map<string, PostStats>();
      for (let i = 0; i < videoIds.length; i += 50) {
        const ids = videoIds.slice(i, i + 50);
        const token = await accessToken();
        const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&${new URLSearchParams({ id: ids.join(","), maxResults: "50" })}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          const err = await failure(res, secrets());
          if (err.status === 403 && /permission|scope/i.test(`${err.reason} ${err.message}`)) {
            throw new StatsPermissionError("youtube", "유튜브 통계 권한이 없습니다. 채널 연결에서 유튜브를 다시 연결하세요.");
          }
          throw err;
        }
        const j = (await res.json()) as { items?: { id?: string; statistics?: Record<string, string> }[] };
        for (const it of j.items ?? []) {
          if (!it.id) continue;
          const s = it.statistics ?? {};
          out.set(it.id, { views: statNumber(s.viewCount), likes: statNumber(s.likeCount), comments: statNumber(s.commentCount), shares: null });
        }
      }
      return out;
    },
    async setThumbnail(videoId, image) {
      const token = await accessToken();
      const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?${new URLSearchParams({ videoId })}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "image/jpeg" },
        body: new Uint8Array(image),
      });
      if (!res.ok) throw await failure(res, secrets());
    },
  };
}
