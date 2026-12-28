// Plan B: one scene as an AI video clip (Higgsfield API, Seedance 2.5 image-to-video). PAID: the API
// has its own prepaid balance, separate from the higgsfield.ai subscription credits, so this runs
// only when the operator has set the keys. Recorded in api_usage before each call, 3 a day.
// Docs: https://docs.higgsfield.ai/docs/models/seedance-2-5/image-to-video.md
import type { ContentDb } from "@repo/content";
import { reserveDailyCall } from "../references/usage";

export const CLIP_PROVIDER = "higgsfield";
export const CLIP_DAILY_LIMIT = 3;
export const CLIP_SECONDS = 5;
const BASE = "https://api.higgsfield.ai";
const MODEL_PATH = "/bytedance/seedance-2.5/image-to-video";
const TIMEOUT_MS = 8 * 60_000;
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
  /** An MP4 that starts from the picture at imageUrl (a short-lived signed URL). onSubmitted gets the
   *  id of the paid request before polling; pass it back as requestId to resume without paying again. */
  generate(args: { imageUrl: string; prompt: string; requestId?: string; onSubmitted?: (id: string) => Promise<void> }): Promise<Buffer>;
}

/** Korean reason for the operator's notice. */
export function describeClipError(e: unknown): string {
  const err = e as { name?: string; status?: number };
  if (err?.name === "DailyLimitError") return `오늘 AI 영상 한도(하루 ${CLIP_DAILY_LIMIT}회)를 다 썼습니다.`;
  if (err?.name === "AdClipError") {
    if (err.status === 401) return "Higgsfield가 API 키를 거부했습니다. 키를 확인하세요.";
    if (err.status === 402 || err.status === 403) return "Higgsfield API 잔액이 부족하거나 권한이 없습니다. 잔액을 확인하세요.";
    if (err.status === 408) return "AI 영상이 제한 시간 안에 끝나지 않았습니다.";
  }
  return "AI 영상을 만들지 못했습니다.";
}

export function createHiggsfieldClips({
  keyId,
  keySecret,
  db,
  fetch = globalThis.fetch,
  now = () => new Date(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}: {
  keyId: string;
  keySecret: string;
  db: ContentDb;
  fetch?: Fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}): AdClips {
  const authorization = `Key ${keyId}:${keySecret}`;
  const readJson = async (res: Response) => {
    const body = (await res.json().catch(() => ({}))) as { status?: string; request_id?: string; video?: { url?: string } };
    // The body is not quoted: only the status goes into logs.
    if (!res.ok) throw new AdClipError(res.status, `Higgsfield request failed: HTTP ${res.status}`);
    return body;
  };
  const submit = async (imageUrl: string, prompt: string) => {
    await reserveDailyCall(db, { provider: CLIP_PROVIDER, endpoint: "image-to-video", limit: CLIP_DAILY_LIMIT, now: now() });
    const res = await fetch(BASE + MODEL_PATH, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ image_url: imageUrl, prompt, duration: CLIP_SECONDS, resolution: "720p", generate_audio: false }),
      signal: AbortSignal.timeout(60_000),
    });
    // A 4xx is a clear no. After a 5xx or a lost answer the request may still have been accepted.
    if (res.status >= 400 && res.status < 500) throw new AdClipError(res.status, `Higgsfield refused the request: HTTP ${res.status}`, true);
    const id = (await readJson(res)).request_id;
    if (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new AdClipError(502, "Higgsfield returned no request id");
    return id;
  };
  /** null when the check itself failed for a moment (network, 429, 5xx): ask again later. */
  const check = async (id: string) => {
    try {
      return await readJson(await fetch(`${BASE}/requests/${id}/status`, { headers: { authorization }, signal: AbortSignal.timeout(30_000) }));
    } catch (e) {
      if (e instanceof AdClipError && e.status < 500 && e.status !== 429) throw e;
      return null;
    }
  };
  return {
    async generate({ imageUrl, prompt, requestId, onSubmitted }) {
      let id = requestId;
      if (!id) {
        id = await submit(imageUrl, prompt);
        await onSubmitted?.(id);
      }
      let wait = 3_000;
      for (let waited = 0; waited < TIMEOUT_MS; waited += wait, wait = Math.min(10_000, wait + 1_000)) {
        await sleep(wait);
        const r = await check(id);
        if (!r) continue;
        if (r.status === "completed") {
          const url = r.video?.url;
          if (!url?.startsWith("https://")) throw new AdClipError(502, "Higgsfield returned no video URL");
          // The key is not sent to the file host.
          const file = await fetch(url, { signal: AbortSignal.timeout(120_000) });
          if (!file.ok) throw new AdClipError(502, `clip download failed: HTTP ${file.status}`);
          const mp4 = Buffer.from(await file.arrayBuffer());
          if (mp4.length > MAX_CLIP_BYTES || mp4.subarray(4, 8).toString("latin1") !== "ftyp") throw new AdClipError(502, "the clip is not a usable MP4");
          return mp4;
        }
        if (r.status !== "queued" && r.status !== "in_progress") throw new AdClipError(422, `Higgsfield ended with status ${String(r.status).slice(0, 20)}`);
      }
      throw new AdClipError(408, "Higgsfield timed out");
    },
  };
}
