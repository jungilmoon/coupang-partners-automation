// Step 13-2: Threads API client (graph.threads.com, the CashPick account's 60-day token).
// A video post is a container (media_type=VIDEO, video_url = a short-lived signed R2 URL, the AI
// label) that Threads downloads and processes; we wait for FINISHED, then publish. The link goes
// in our own text reply (video posts take no link attachment). The token travels in the
// Authorization header and is scrubbed from error messages.
import { StatsPermissionError, isMetaPermissionError, parseInsights, type PostStats } from "./stats";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const GRAPH = "https://graph.threads.com";
const VERSION = "v1.0";

export class ThreadsError extends Error {
  constructor(
    readonly status: number,
    /** Graph error code ("190"), a container error_message ("INVALID_ASPEC_RATIO") or our own reason. */
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "ThreadsError";
  }
}

const CONTAINER_ERRORS: Record<string, string> = {
  FAILED_DOWNLOADING_VIDEO: "스레드가 영상 파일을 내려받지 못했습니다(서명 주소 만료 또는 R2 접근 문제)",
  FAILED_PROCESSING_AUDIO: "스레드가 영상의 소리를 처리하지 못했습니다",
  FAILED_PROCESSING_VIDEO: "스레드가 영상을 처리하지 못했습니다",
  INVALID_ASPEC_RATIO: "영상 화면 비율이 스레드 기준에 맞지 않습니다",
  INVALID_BIT_RATE: "영상 비트레이트가 스레드 기준에 맞지 않습니다",
  INVALID_DURATION: "영상 길이가 스레드 기준(5분 이하)에 맞지 않습니다",
  INVALID_FRAME_RATE: "영상 프레임 수가 스레드 기준(23~60fps)에 맞지 않습니다",
  INVALID_AUDIO_CHANNELS: "영상 소리 채널 수가 스레드 기준에 맞지 않습니다",
  INVALID_AUDIO_CHANNEL_LAYOUT: "영상 소리 채널 배치가 스레드 기준에 맞지 않습니다",
};

/** Korean reason for the admin, jobs and alerts. */
export function describeThreadsError(e: unknown): string {
  if (!(e instanceof ThreadsError)) return e instanceof Error ? e.message : String(e);
  if (CONTAINER_ERRORS[e.reason]) return `${CONTAINER_ERRORS[e.reason]}.`;
  if (e.reason === "timeout") return "스레드가 5분 안에 영상 처리를 끝내지 못했습니다. 잠시 뒤 다시 올리세요.";
  if (e.reason === "EXPIRED") return "스레드 업로드 준비가 만료되었습니다. 다시 올리세요.";
  if (e.reason === "190" || e.status === 401) return "스레드 연결이 끊겼거나 토큰이 만료되었습니다. 채널 연결에서 스레드를 다시 연결하세요.";
  if (e.reason === "10" || e.reason === "200" || e.status === 403) return `스레드 권한이 부족합니다(앱 권한과 테스터 등록 확인): ${e.message}`;
  if (e.reason === "4" || e.reason === "17" || e.reason === "32" || e.status === 429) return "스레드 호출 한도에 걸렸습니다. 잠시 뒤 다시 시도하세요.";
  return `스레드 오류입니다: ${e.message}`;
}

export interface ThreadsClient {
  /** Container → wait for FINISHED → publish. Returns the post id and its permalink (if shown). */
  publishVideo(input: { videoUrl: string; text: string }): Promise<{ id: string; permalink: string | null }>;
  /** A text reply under one of our posts; returns the reply's id. */
  reply(input: { replyToId: string; text: string }): Promise<string>;
  deletePost(id: string): Promise<void>;
  /** A fresh 60-day token (the current one must be at least 24 hours old). */
  refreshToken(): Promise<{ token: string; expiresIn: number }>;
  /** Step 14: lifetime views, likes, replies, shares of one post (threads_manage_insights). */
  insights(mediaId: string): Promise<PostStats>;
}

export function createThreadsClient({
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
}): ThreadsClient {
  const auth = { authorization: `Bearer ${token}` };
  const scrub = (s: string) => s.split(token).join("[redacted]");

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${GRAPH}${path}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } } & T;
    if (!res.ok || j.error) {
      throw new ThreadsError(res.status, String(j.error?.code ?? res.status), scrub(j.error?.message ?? `HTTP ${res.status}`).slice(0, 300));
    }
    return j;
  }
  const form = (fields: Record<string, string>) => ({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

  /** Waits until the container can be published (Threads asks to poll, at most about 5 minutes). */
  async function waitFinished(containerId: string): Promise<void> {
    let waited = 0;
    for (;;) {
      const j = await call<{ status?: string; error_message?: string }>(`/${VERSION}/${encodeURIComponent(containerId)}?fields=status,error_message`);
      if (j.status === "FINISHED" || j.status === "PUBLISHED") return;
      if (j.status === "ERROR") throw new ThreadsError(200, j.error_message ?? "UNKNOWN", `container ${j.error_message ?? "error"}`);
      if (j.status === "EXPIRED") throw new ThreadsError(200, "EXPIRED", "container expired");
      if (waited + intervalMs > maxWaitMs) throw new ThreadsError(200, "timeout", "container still in progress");
      await sleep(intervalMs);
      waited += intervalMs;
    }
  }

  async function publish(fields: Record<string, string>): Promise<string> {
    const { id: containerId } = await call<{ id?: string }>(`/${VERSION}/${encodeURIComponent(userId)}/threads`, form(fields));
    if (!containerId) throw new ThreadsError(200, "no_id", "Threads returned no container id");
    await waitFinished(containerId);
    const { id } = await call<{ id?: string }>(`/${VERSION}/${encodeURIComponent(userId)}/threads_publish`, form({ creation_id: containerId }));
    if (!id) throw new ThreadsError(200, "no_id", "Threads returned no post id");
    return id;
  }

  return {
    async publishVideo({ videoUrl, text }) {
      const id = await publish({ media_type: "VIDEO", video_url: videoUrl, text, is_made_with_ai: "true" });
      let permalink: string | null = null;
      try {
        permalink = (await call<{ permalink?: string }>(`/${VERSION}/${encodeURIComponent(id)}?fields=permalink`)).permalink ?? null;
      } catch {
        // The permalink is a convenience; the post is up.
      }
      return { id, permalink };
    },
    async reply({ replyToId, text }) {
      return publish({ media_type: "TEXT", text, reply_to_id: replyToId });
    },
    async deletePost(id) {
      await call(`/${VERSION}/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
    async refreshToken() {
      // The docs pass the token being refreshed as the access_token query parameter (server side only).
      const j = await call<{ access_token?: string; expires_in?: number }>(`/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: token })}`);
      if (!j.access_token) throw new ThreadsError(200, "no_token", "Threads returned no token");
      return { token: j.access_token, expiresIn: j.expires_in ?? 60 * 24 * 3600 };
    },
    async insights(mediaId) {
      try {
        const body = await call<unknown>(`/${VERSION}/${encodeURIComponent(mediaId)}/insights?metric=views,likes,replies,reposts,shares`);
        return parseInsights(body, { views: ["views"], likes: ["likes"], comments: ["replies"], shares: ["shares", "reposts"] });
      } catch (e) {
        if (e instanceof ThreadsError && isMetaPermissionError(e.status, e.reason, e.message)) {
          throw new StatsPermissionError("threads", "스레드 조회수 권한(threads_manage_insights)이 없습니다. 채널 연결에서 스레드를 다시 연결하세요.");
        }
        throw e;
      }
    },
  };
}
