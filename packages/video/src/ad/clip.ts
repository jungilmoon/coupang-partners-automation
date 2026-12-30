// Plan B: one scene as an AI video clip. PAID, and not tied to one company: a client is made only when
// the operator sets AD_CLIP_PROVIDER and AD_CLIP_API_KEY (see adClipConfig). To add another video API,
// add its name to AD_CLIP_PROVIDERS and its client to CLIENTS below. Every client records the call in
// api_usage before it is sent (3 a day) and hands out the id of the paid request as soon as it has one.
import { adClipConfig, type AdClipProvider, type ContentDb } from "@repo/content";
import { reserveDailyCall } from "../references/usage";

export const CLIP_DAILY_LIMIT = 3;
export const CLIP_SECONDS = 5;
const MAX_CLIP_BYTES = 60 * 1024 * 1024;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class AdClipError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The API refused the request, so nothing was started or charged. */
    readonly rejected = false,
  ) {
    super(message);
    this.name = "AdClipError";
  }
}

export interface AdClips {
  /** An upright MP4 of CLIP_SECONDS. onSubmitted gets the id of the paid request as soon as there is
   *  one; pass it back as requestId to fetch the same clip without paying again. */
  generate(args: { prompt: string; requestId?: string; onSubmitted?: (id: string) => Promise<void> }): Promise<Buffer>;
}

export interface AdClipOptions {
  apiKey: string;
  db: ContentDb;
  fetch?: Fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

/** Korean reason for the operator's notice. */
export function describeClipError(e: unknown): string {
  const err = e as { name?: string; status?: number };
  if (err?.name === "DailyLimitError") return `오늘 AI 영상 한도(하루 ${CLIP_DAILY_LIMIT}회)를 다 썼습니다.`;
  if (err?.name === "AdClipError") {
    if (err.status === 401 || err.status === 403) return "영상 API가 키를 거부했습니다. AD_CLIP_API_KEY와 결제 설정을 확인하세요.";
    if (err.status === 402 || err.status === 429) return "영상 API의 잔액이나 사용 한도가 부족합니다.";
    if (err.status === 408) return "AI 영상이 제한 시간 안에 끝나지 않았습니다.";
  }
  return "AI 영상을 만들지 못했습니다.";
}

const checkedMp4 = (mp4: Buffer) => {
  if (mp4.length > MAX_CLIP_BYTES || mp4.subarray(4, 8).toString("latin1") !== "ftyp") throw new AdClipError(502, "the clip is not a usable MP4");
  return mp4;
};

/**
 * Gemini Omni (paid tier only; about $0.07 a second at 720p, read on 2026-12-30).
 * Docs: https://aistudio.google.com/docs/omni . Written from the docs and tested with a fake network
 * only: the first real call must be watched by the operator.
 */
export function createGeminiOmniClips({ apiKey, db, fetch = globalThis.fetch, now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: AdClipOptions): AdClips {
  const BASE = "https://generativelanguage.googleapis.com/v1beta";
  const headers = { "x-goog-api-key": apiKey };
  const TIMEOUT_MS = 8 * 60_000;

  /** Asks for the clip; the answer comes when it is made. */
  const submit = async (prompt: string): Promise<{ file: string } | { mp4: Buffer }> => {
    await reserveDailyCall(db, { provider: "gemini-omni", endpoint: "clip", limit: CLIP_DAILY_LIMIT, now: now() });
    const res = await fetch(`${BASE}/interactions`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemini-omni-1.2-flash",
        input: prompt,
        response_format: { type: "video", aspect_ratio: "9:16", resolution: "720p", duration: `${CLIP_SECONDS}s`, delivery: "uri" },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // These are a clear no. After a timeout (408), a 5xx or a lost answer the clip may still have been made and charged.
    if (!res.ok) throw new AdClipError(res.status, `Gemini Omni failed: HTTP ${res.status}`, [400, 401, 402, 403, 404, 422, 429].includes(res.status));
    const video = findVideo(await res.json().catch(() => null));
    const file = /\/files\/([A-Za-z0-9_-]{1,100})/.exec(video?.uri ?? "")?.[1];
    if (file) return { file };
    if (video?.data) return { mp4: Buffer.from(video.data, "base64") };
    throw new AdClipError(502, "Gemini Omni returned no video");
  };
  const download = async (file: string): Promise<Buffer> => {
    for (let waited = 0; waited < TIMEOUT_MS; waited += 5_000) {
      const res = await fetch(`${BASE}/files/${file}`, { headers, signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (res && !res.ok && res.status < 500 && res.status !== 429) throw new AdClipError(res.status, `Gemini file check failed: HTTP ${res.status}`);
      const state = res?.ok ? ((await res.json().catch(() => ({}))) as { state?: string }).state : undefined;
      if (state === "FAILED") throw new AdClipError(422, "Gemini could not make the clip");
      if (state === "ACTIVE") {
        const body = await fetch(`${BASE}/files/${file}:download?alt=media`, { headers, signal: AbortSignal.timeout(120_000) });
        if (!body.ok) throw new AdClipError(502, `clip download failed: HTTP ${body.status}`);
        return Buffer.from(await body.arrayBuffer());
      }
      await sleep(5_000);
    }
    throw new AdClipError(408, "Gemini Omni timed out");
  };
  return {
    async generate({ prompt, requestId, onSubmitted }) {
      if (requestId) return checkedMp4(await download(requestId));
      const made = await submit(prompt);
      if ("mp4" in made) return checkedMp4(made.mp4);
      await onSubmitted?.(made.file);
      return checkedMp4(await download(made.file));
    },
  };
}

/** The first video item anywhere in the answer's steps. */
function findVideo(node: unknown): { uri?: string; data?: string } | null {
  if (!node || typeof node !== "object") return null;
  const o = node as Record<string, unknown>;
  if (o.type === "video" && (typeof o.uri === "string" || typeof o.data === "string")) return o as { uri?: string; data?: string };
  for (const v of Object.values(o)) {
    const hit = findVideo(v);
    if (hit) return hit;
  }
  return null;
}

const CLIENTS: Record<AdClipProvider, (o: AdClipOptions) => AdClips> = { "gemini-omni": createGeminiOmniClips };

/** null (plan B becomes plan A) until a video API is connected. */
export function createAdClips(env: Record<string, string | undefined>, options: Omit<AdClipOptions, "apiKey">): AdClips | null {
  const config = adClipConfig(env);
  return config ? CLIENTS[config.provider]({ ...options, apiKey: config.key }) : null;
}
