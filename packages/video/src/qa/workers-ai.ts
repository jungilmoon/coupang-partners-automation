// Step 12: QA checks on the Workers AI free tier (10,000 neurons a day). Whisper large-v3-turbo
// transcribes the narration (about 47 neurons per audio minute) and Llama 3.2 Vision reads the
// text in product photos (about 30 neurons a photo) so prices and sale text can be caught. Calls are recorded in api_usage
// before they are sent and capped per KST day. The token goes in a header only.
import { answersLogo, hasName, isUnsuitable, r2CredentialsFromEnv, showsLettering, type ContentDb } from "@repo/content";
import { reserveDailyCall } from "../references/usage";
import { createMemoryStorage, createR2Storage, type ObjectStorage } from "../voice/clients";
import { buildWav, parseWav } from "../voice/wav";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

const PROVIDER = "cf-ai";
const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const VISION = "@cf/meta/llama-3.2-11b-vision-instruct";
/** One transcript per video and a few photos each: well inside the free neurons. "footage-check":
 *  up to 18 pictures per ad video, some asked twice (about 30 neurons each, measured 2027-01-01). */
export const QA_DAILY_LIMITS = Object.freeze({ whisper: 30, "llama-vision": 100, "footage-check": 250 });

export class WorkersAiQaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "WorkersAiQaError";
  }
}

/** Shown in the QA report when Cloudflare refuses with HTTP 429 (free neurons used up for the day). */
export const WORKERS_AI_QUOTA_MESSAGE = "Cloudflare 무료 한도 소진(24시간 안에 다시 풀림)";

/** The daily free allocation is used up: further calls today will be refused too. */
export function isWorkersAiQuotaError(e: unknown): e is WorkersAiQaError {
  return e instanceof WorkersAiQaError && e.status === 429;
}

export interface QaAi {
  /** `hint`: product names (Whisper's initial_prompt) so rare names are heard as written. */
  transcribe(wav: Buffer, hint?: string): Promise<string>;
  /** Every piece of text the model can read in a product photo ("" when none). */
  readPhotoText(image: Buffer): Promise<string>;
  /** What a stock clip's preview picture shows, in plain English (@repo/content decides if it fits). */
  describePicture(image: Buffer): Promise<string>;
}

const DESCRIBE_PROMPT =
  "Describe this picture in plain English. Start with any person, child, face or hand you can see and what they do; when only hands or arms are in it, start with Only hands; if nobody is in it, start with the word Empty. Then write \"Logo:\" and the brand name you can read on anything, or \"Logo: none\". Then, in two short sentences, the place and the main objects. Never write about anything else that is missing or not visible.";
/** The model often describes a picture well but forgets the "Logo:" line (2027-01-01); asked alone, it answers in this form. */
const LOGO_PROMPT = 'Is a brand name or a company logo readable anywhere in this picture? Answer with one line only: "Logo: " and the name, or "Logo: none".';

/** "A Shell sign above a pump": a name in the description is not overruled by a later "none". */
const namesSomething = (seen: string) =>
  seen
    .split(/[\r\n]+|(?<=[.!?:])\s+/)
    .map((s) => s.replace(/^[\s*+\-"']+/, ""))
    .some((s) => s !== "" && hasName(s));

/**
 * Asking the model "is there a price?" gave false alarms on plain boxes (2026-12-18), so it only
 * reads the text and @repo/content's photoFindingFromText decides.
 */
const PHOTO_PROMPT =
  "Read every piece of text printed in this image (labels, stickers, badges, overlays), exactly as written, one per line. If there is no text, answer NONE. Output only the text lines.";

/** Mono 16-bit WAV at any rate → 16 kHz (linear interpolation): smaller upload, Whisper's rate. */
export function resampleTo16k(wav: Buffer): Buffer {
  const { sampleRate, data } = parseWav(wav);
  if (sampleRate === 16000) return wav;
  const inN = Math.floor(data.length / 2);
  const outN = Math.floor((inN * 16000) / sampleRate);
  const out = Buffer.alloc(outN * 2);
  for (let i = 0; i < outN; i++) {
    const pos = (i * sampleRate) / 16000;
    const k = Math.floor(pos);
    const a = data.readInt16LE(Math.min(k, inN - 1) * 2);
    const b = data.readInt16LE(Math.min(k + 1, inN - 1) * 2);
    out.writeInt16LE(Math.round(a + (b - a) * (pos - k)), i * 2);
  }
  return buildWav(out, 16000);
}

export function createWorkersAiQa({
  accountId,
  token,
  db,
  fetch = globalThis.fetch,
  now = () => new Date(),
}: {
  accountId: string;
  token: string;
  db: ContentDb;
  fetch?: Fetch;
  now?: () => Date;
}): QaAi {
  async function run(model: string, endpoint: keyof typeof QA_DAILY_LIMITS, body: unknown) {
    await reserveDailyCall(db, { provider: PROVIDER, endpoint, limit: QA_DAILY_LIMITS[endpoint], now: now() });
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { result?: Record<string, unknown>; errors?: { code?: number; message?: string }[] };
    if (!res.ok || !json.result) {
      const errors = json.errors ?? [];
      const detail = errors.map((e) => e.message ?? "").join("; ").split(token).join("[redacted]").slice(0, 200);
      if (errors.some((e) => e.code === 5016) || /agree/i.test(detail)) {
        throw new WorkersAiQaError(res.status, "Workers AI 비전 모델의 Meta 라이선스 동의가 필요합니다(처음 한 번, 'agree' 요청).");
      }
      if (res.status === 429) throw new WorkersAiQaError(429, WORKERS_AI_QUOTA_MESSAGE);
      throw new WorkersAiQaError(res.status, `Workers AI ${endpoint} failed: HTTP ${res.status}${detail ? ` (${detail})` : ""}`);
    }
    return json.result;
  }
  return {
    async transcribe(wav, hint) {
      const result = await run(WHISPER, "whisper", {
        audio: resampleTo16k(wav).toString("base64"),
        language: "ko",
        task: "transcribe",
        ...(hint ? { initial_prompt: hint.slice(0, 300) } : {}),
      });
      if (typeof result.text !== "string") throw new WorkersAiQaError(200, "Whisper answer had no text");
      return result.text;
    },
    async readPhotoText(image) {
      const result = await run(VISION, "llama-vision", {
        messages: [{ role: "user", content: PHOTO_PROMPT }],
        image: [...image],
        max_tokens: 150,
        temperature: 0,
      });
      if (typeof result.response !== "string") throw new WorkersAiQaError(200, "vision answer had no text");
      return /^\s*none\s*$/i.test(result.response) ? "" : result.response;
    },
    async describePicture(image) {
      const ask = async (content: string, max_tokens: number) => {
        const result = await run(VISION, "footage-check", { messages: [{ role: "user", content }], image: [...image], max_tokens, temperature: 0 });
        if (typeof result.response !== "string" || !result.response.trim()) throw new WorkersAiQaError(200, "vision answer had no text");
        return result.response.trim();
      };
      const seen = await ask(DESCRIBE_PROMPT, 160);
      // Not asked again when the picture is refused anyway (without a "Logo:" line the caller refuses it).
      return answersLogo(seen) || isUnsuitable(seen) || showsLettering(seen) || namesSomething(seen) ? seen : `${seen}\n${await ask(LOGO_PROMPT, 30)}`;
    },
  };
}

export interface QaClients {
  storage: ObjectStorage;
  /** null without CLOUDFLARE_AI_TOKEN: the transcript and photo checks are reported as skipped. */
  ai: QaAi | null;
  fetch: Fetch;
}

export function createQaClients(db: ContentDb, env: Env, { fetch = globalThis.fetch }: { fetch?: Fetch } = {}): QaClients {
  const r2 = r2CredentialsFromEnv(env);
  if (env.NODE_ENV === "production" && !r2) throw new Error("QA is not configured in production: set R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET");
  const token = env.CLOUDFLARE_AI_TOKEN?.trim();
  if (!r2) return { storage: createMemoryStorage(), ai: null, fetch };
  return {
    storage: createR2Storage(r2, { fetch }),
    ai: token ? createWorkersAiQa({ accountId: r2.accountId, token, db, fetch }) : null,
    fetch,
  };
}
