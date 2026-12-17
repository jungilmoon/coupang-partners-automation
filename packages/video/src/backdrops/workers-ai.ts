// Step 11-3: AI mood backgrounds from Cloudflare Workers AI (FLUX.1 schnell, free tier of 10,000
// neurons a day; one 1024×1024 image at 4 steps is about 58 neurons). Calls are recorded in
// api_usage before they are sent and capped per KST day. The token goes in a header only.
import { isKnownBackdrop, type ContentDb } from "@repo/content";
import { reserveDailyCall } from "../references/usage";

export const BACKDROP_PROVIDER = "cf-ai";
const MODEL = "@cf/black-forest-labs/flux-1-schnell";
/** 60 images ≈ 3,500 neurons: about a third of the free daily allowance. */
export const BACKDROP_DAILY_LIMIT = 60;

export class WorkersAiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "WorkersAiError";
  }
}

export interface BackdropImages {
  /** A JPEG for the prompt. */
  generate(prompt: string): Promise<Buffer>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createWorkersAiImages({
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
}): BackdropImages {
  return {
    async generate(prompt) {
      // Only the fixed space descriptions: no product name or brand can ever reach the model.
      if (!isKnownBackdrop(prompt)) throw new Error("backdrop prompt is not one of the fixed prompts");
      await reserveDailyCall(db, { provider: BACKDROP_PROVIDER, endpoint: "flux-1-schnell", limit: BACKDROP_DAILY_LIMIT, now: now() });
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ prompt, steps: 4 }),
      });
      const body = (await res.json().catch(() => ({}))) as { result?: { image?: string }; errors?: { message?: string }[] };
      if (!res.ok || !body.result?.image) {
        const detail = (body.errors ?? []).map((e) => e.message ?? "").join("; ").split(token).join("[redacted]").slice(0, 200);
        throw new WorkersAiError(res.status, `Workers AI image failed: HTTP ${res.status}${detail ? ` (${detail})` : ""}`);
      }
      return Buffer.from(body.result.image, "base64");
    },
  };
}

/** One image per distinct prompt, returned in scene order. */
export async function generateBackdrops(images: BackdropImages, prompts: string[]): Promise<Buffer[]> {
  const cache = new Map<string, Buffer>();
  const out: Buffer[] = [];
  for (const p of prompts) {
    if (!cache.has(p)) cache.set(p, await images.generate(p));
    out.push(cache.get(p)!);
  }
  return out;
}
