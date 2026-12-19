// Step 13-3: Instagram Reels client (Unified login / Facebook Login for Business: graph.facebook.com
// with the system-user token, which does not expire). A reel is a container (media_type=REELS, video_url and
// cover_url = short-lived signed R2 URLs, the AI label) that Instagram downloads and processes; we
// wait for FINISHED, then publish. Links in captions and comments are not clickable, so readers are
// sent to the profile link; our comment only carries the address to copy. The API cannot delete a
// published reel. The token travels in the Authorization header and is scrubbed from errors.
import { StatsPermissionError, isMetaPermissionError, parseInsights, type PostStats } from "./stats";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const GRAPH = "https://graph.facebook.com";
const VERSION = "v27.0";

export class InstagramError extends Error {
  constructor(
    readonly status: number,
    /** Graph error code ("190"), a container status ("ERROR", "EXPIRED") or our own reason. */
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "InstagramError";
  }
}

/** Korean reason for the admin, jobs and alerts. */
export function describeInstagramError(e: unknown): string {
  if (!(e instanceof InstagramError)) return e instanceof Error ? e.message : String(e);
  if (e.reason === "ERROR") return "인스타그램이 영상을 처리하지 못했습니다(영상 규격이나 R2 접근 확인).";
  if (e.reason === "timeout") return "인스타그램이 5분 안에 영상 처리를 끝내지 못했습니다. 잠시 뒤 다시 올리세요.";
  if (e.reason === "EXPIRED") return "인스타그램 업로드 준비가 만료되었습니다. 다시 올리세요.";
  if (e.reason === "190" || e.status === 401) return "인스타그램 연결이 끊겼습니다(토큰이 취소됨). 채널 연결에서 인스타그램을 다시 연결하세요.";
  if (e.reason === "10" || e.reason === "200" || e.status === 403) return `인스타그램 권한이 부족합니다(프로페셔널 계정과 앱 권한 확인): ${e.message}`;
  if (e.reason === "4" || e.reason === "9" || e.reason === "17" || e.reason === "32" || e.status === 429) return "인스타그램 호출 한도에 걸렸습니다. 잠시 뒤 다시 시도하세요.";
  return `인스타그램 오류입니다: ${e.message}`;
}

export interface InstagramClient {
  /**
   * Reel container → wait for FINISHED → publish. Returns the media id, its permalink (if shown) and
   * a note when the AI label had to be left out (the docs do not confirm it for Unified login).
   */
  publishReel(input: { videoUrl: string; coverUrl: string; caption: string }): Promise<{ id: string; permalink: string | null; note: string | null }>;
  /** A comment under one of our reels; returns the comment's id. */
  comment(mediaId: string, text: string): Promise<string>;
  /** Step 14: lifetime views, likes, comments, shares of one reel (instagram_manage_insights; may lag 48h). */
  insights(mediaId: string): Promise<PostStats>;
}

export function createInstagramClient({
  token,
  userId,
  fetch = globalThis.fetch,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  maxWaitMs = 300_000,
  intervalMs = 15_000,
}: {
  token: string;
  userId: string;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<void>;
  maxWaitMs?: number;
  intervalMs?: number;
}): InstagramClient {
  const auth = { authorization: `Bearer ${token}` };
  const scrub = (s: string) => s.split(token).join("[redacted]");

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${GRAPH}${path}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } } & T;
    if (!res.ok || j.error) {
      throw new InstagramError(res.status, String(j.error?.code ?? res.status), scrub(j.error?.message ?? `HTTP ${res.status}`).slice(0, 300));
    }
    return j;
  }
  const form = (fields: Record<string, string>) => ({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

  /** Waits until the container can be published (Instagram asks to poll, at most about 5 minutes). */
  async function waitFinished(containerId: string): Promise<void> {
    let waited = 0;
    for (;;) {
      const j = await call<{ status_code?: string }>(`/${VERSION}/${encodeURIComponent(containerId)}?fields=status_code`);
      if (j.status_code === "FINISHED" || j.status_code === "PUBLISHED") return;
      if (j.status_code === "ERROR") throw new InstagramError(200, "ERROR", "container error");
      if (j.status_code === "EXPIRED") throw new InstagramError(200, "EXPIRED", "container expired");
      if (waited + intervalMs > maxWaitMs) throw new InstagramError(200, "timeout", "container still in progress");
      await sleep(intervalMs);
      waited += intervalMs;
    }
  }

  return {
    async publishReel({ videoUrl, coverUrl, caption }) {
      const fields = { media_type: "REELS", video_url: videoUrl, cover_url: coverUrl, caption, share_to_feed: "true" };
      const create = (extra: Record<string, string>) => call<{ id?: string }>(`/${VERSION}/${encodeURIComponent(userId)}/media`, form({ ...fields, ...extra }));
      let note: string | null = null;
      let containerId: string | undefined;
      try {
        ({ id: containerId } = await create({ is_ai_generated: "true" }));
      } catch (e) {
        // The AI label is documented for Instagram Login; if Unified login refuses it, post once without it.
        if (!(e instanceof InstagramError) || !/is_ai_generated/i.test(e.message)) throw e;
        ({ id: containerId } = await create({}));
        note = "인스타그램이 AI 생성 표시 값을 받지 않아 표시 없이 올렸습니다. 인스타그램 앱에서 'AI 정보' 표시를 직접 켜 주세요.";
      }
      if (!containerId) throw new InstagramError(200, "no_id", "Instagram returned no container id");
      await waitFinished(containerId);
      const { id } = await call<{ id?: string }>(`/${VERSION}/${encodeURIComponent(userId)}/media_publish`, form({ creation_id: containerId }));
      if (!id) throw new InstagramError(200, "no_id", "Instagram returned no media id");
      let permalink: string | null = null;
      try {
        permalink = (await call<{ permalink?: string }>(`/${VERSION}/${encodeURIComponent(id)}?fields=permalink`)).permalink ?? null;
      } catch {
        // The permalink is a convenience; the reel is up.
      }
      return { id, permalink, note };
    },
    async comment(mediaId, text) {
      const { id } = await call<{ id?: string }>(`/${VERSION}/${encodeURIComponent(mediaId)}/comments`, form({ message: text }));
      if (!id) throw new InstagramError(200, "no_id", "Instagram returned no comment id");
      return id;
    },
    async insights(mediaId) {
      try {
        const body = await call<unknown>(`/${VERSION}/${encodeURIComponent(mediaId)}/insights?metric=views,likes,comments,shares,saved`);
        return parseInsights(body, { views: ["views"], likes: ["likes"], comments: ["comments"], shares: ["shares"] });
      } catch (e) {
        if (e instanceof InstagramError && isMetaPermissionError(e.status, e.reason, e.message)) {
          throw new StatsPermissionError("instagram", "인스타그램 조회수 권한(instagram_manage_insights)이 없습니다. 이 권한이 든 로그인 구성으로 다시 연결하세요.");
        }
        throw e;
      }
    },
  };
}
