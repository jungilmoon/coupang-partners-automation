// Ad-style videos: pictures of a fictional person using the kind of product (Cloudflare Workers AI,
// FLUX.2 klein, free tier). The prompt is built here from fixed person/place sentences plus a checked
// action sentence, so no product name, brand or free text can reach the model. Every call is
// recorded in api_usage before it is sent and capped per KST day.
import { adActionIssue, adFramePrompt, adFrameSpecs, type AdAssets, type AdPlan, type ContentDb } from "@repo/content";
import jpeg from "jpeg-js";
import { BACKDROP_PROVIDER, WorkersAiError } from "../backdrops/workers-ai";
import { reserveDailyCall } from "../references/usage";

const MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const AD_IMAGE_ENDPOINT = "flux-2-klein-4b";
export const AD_IMAGE_WIDTH = 864;
export const AD_IMAGE_HEIGHT = 1536;
/**
 * About 165 neurons a picture (26.05 per 512×512 output tile, 5.37 per input tile): 45 are about
 * 7,400 of the 10,000 free neurons a day. Four videos of 8 pictures stay under the 80% at which
 * the automatic pipeline pauses.
 */
export const AD_IMAGE_DAILY_LIMIT = 45;
/** Reference pictures must be smaller than 512×512. */
const REFERENCE_MAX = 504;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface AdImages {
  /** A JPEG for the prompt; `references` (at most three) keep the same person, room, moment and face. */
  generate(prompt: string, references: Buffer[]): Promise<Buffer>;
}

/** Shrinks a JPEG so its longer side is at most `max` pixels (area average). */
export function shrinkJpeg(input: Buffer, max = REFERENCE_MAX): Buffer {
  const src = jpeg.decode(input, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 20, maxMemoryUsageInMB: 128 });
  const k = Math.max(src.width, src.height) / max;
  if (k <= 1) return input;
  const width = Math.max(1, Math.floor(src.width / k));
  const height = Math.max(1, Math.floor(src.height / k));
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * k);
    const y1 = Math.min(src.height, Math.max(y0 + 1, Math.floor((y + 1) * k)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * k);
      const x1 = Math.min(src.width, Math.max(x0 + 1, Math.floor((x + 1) * k)));
      const sum = [0, 0, 0];
      for (let sy = y0; sy < y1; sy++)
        for (let sx = x0; sx < x1; sx++) {
          const at = (sy * src.width + sx) * 4;
          for (let c = 0; c < 3; c++) sum[c]! += src.data[at + c]!;
        }
      const n = (y1 - y0) * (x1 - x0);
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.round(sum[c]! / n);
    }
  }
  return jpeg.encode({ data, width, height }, 90).data;
}

/** The part of a picture the face is in (waist-up framing, face in the upper middle), as shares of its size. */
const FACE_BOX = { x: 0.22, y: 0.08, width: 0.56, height: 0.4 };

/** The face of the first picture on its own, so the model sees its features at a useful size. */
export function faceCloseUp(input: Buffer): Buffer {
  const src = jpeg.decode(input, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 20, maxMemoryUsageInMB: 128 });
  const [x0, y0] = [Math.floor(src.width * FACE_BOX.x), Math.floor(src.height * FACE_BOX.y)];
  const width = Math.max(1, Math.floor(src.width * FACE_BOX.width));
  const height = Math.max(1, Math.floor(src.height * FACE_BOX.height));
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * src.width + x0) * 4;
    data.set(src.data.subarray(from, from + width * 4), y * width * 4);
  }
  return jpeg.encode({ data, width, height }, 92).data;
}

export function createAdImages({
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
}): AdImages {
  return {
    async generate(prompt, references) {
      const form = new FormData();
      form.set("prompt", prompt);
      form.set("width", String(AD_IMAGE_WIDTH));
      form.set("height", String(AD_IMAGE_HEIGHT));
      for (const [i, r] of references.entries()) form.set(`input_image_${i}`, new Blob([new Uint8Array(shrinkJpeg(r))], { type: "image/jpeg" }), `reference-${i}.jpg`);
      await reserveDailyCall(db, { provider: BACKDROP_PROVIDER, endpoint: AD_IMAGE_ENDPOINT, limit: AD_IMAGE_DAILY_LIMIT, now: now() });
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(90_000),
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

/** Without a close-up the pictures are still drawn, only the face is held less tightly. */
function closeUp(jpg: Buffer): Buffer | null {
  try {
    return faceCloseUp(jpg);
  } catch {
    return null;
  }
}

/**
 * Draws the moments in order, each from the first picture, the moment before it and a close-up of the face. The first (the
 * face and the room) is required; any other that fails is left out, and the video then stays on the
 * moment before.
 */
export async function generateAdFrames(
  images: AdImages,
  { plan, productNames, onFrame, onSkip }: { plan: AdPlan; productNames: string[]; onFrame: (id: string, jpg: Buffer) => Promise<void>; onSkip?: (id: string, e: unknown) => void },
): Promise<AdAssets["frames"]> {
  const done = new Map<AdAssets["frames"][number], Buffer>();
  const specs = adFrameSpecs(plan);
  let face: Buffer | null = null;
  for (const spec of specs) {
    const issue = adActionIssue(spec.action, productNames);
    if (issue) throw new Error(`ad frame ${spec.id}: ${issue}`);
  }
  for (const spec of specs) {
    // The moment before may be missing: the last one that was drawn takes its place.
    const [first, ...before] = spec.from;
    const latest = before.length ? [...done.keys()].at(-1) : undefined;
    const from = [...new Set([first, latest])].flatMap((id) => (id && done.has(id) ? [done.get(id)!] : []));
    // Next to the first picture alone (which shows the same face) a close-up only invites a split screen.
    const close = from.length > 1 ? face : null;
    try {
      const jpg = await images.generate(adFramePrompt(plan, spec.action, from.length, Boolean(close)), close ? [...from, close] : from);
      await onFrame(spec.id, jpg);
      done.set(spec.id, jpg);
      if (spec.from.length === 0) face = closeUp(jpg);
    } catch (e) {
      if (spec.from.length === 0) throw e;
      onSkip?.(spec.id, e);
      // Out of quota: the rest would fail the same way.
      if ((e as { name?: string }).name === "DailyLimitError" || (e as { status?: number }).status === 429) break;
    }
  }
  return [...done.keys()];
}
