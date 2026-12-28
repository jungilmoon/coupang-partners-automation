// Step 11-3b: the GitHub Actions side of a render, without Remotion so it can be tested. Reads the
// manifest the worker left in R2, checks it is the run that was asked for, downloads the inputs,
// renders (injected), uploads the MP4 and thumbnails, and reports to the site with a signed body.
import { RenderManifestSchema, fetchCoupangImage, type QaMeasurements, r2CredentialsFromEnv, signR2Request, signRenderCallback, videoRenderKeys, type R2Credentials } from "@repo/content";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

export type RenderFn = (a: { propsPath: string; audioPath: string; outPath: string; imagesDir: string; thumbsDir: string }) => Promise<{
  durationInFrames: number;
  fps: number;
}>;

async function r2Get(creds: R2Credentials, key: string, fetch: Fetch): Promise<Buffer> {
  const { url, headers } = signR2Request(creds, { method: "GET", key });
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`R2 download failed for ${key}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function r2Put(creds: R2Credentials, key: string, body: Buffer, contentType: string, fetch: Fetch): Promise<void> {
  const { url, headers } = signR2Request(creds, { method: "PUT", key, body, contentType });
  const res = await fetch(url, { method: "PUT", headers, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`R2 upload failed for ${key}: HTTP ${res.status}`);
}

/** Kept for callers of the CI module: the checked download lives in @repo/content. */
export const fetchProductImage = fetchCoupangImage;

/** Error text for the callback: short, and never a secret from the environment. */
export function redact(message: string, env: Env): string {
  let out = message;
  for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "RENDER_CALLBACK_SECRET"]) {
    const v = env[k];
    if (v && v.length >= 4) out = out.split(v).join("[redacted]");
  }
  return out.replace(/X-Amz-Signature=[0-9a-f]+/gi, "X-Amz-Signature=[redacted]").slice(0, 400);
}

export async function sendCallback(
  env: Env,
  payload: { code: string; renderId: string; ok: boolean; durationSec?: number; error?: string; measurements?: QaMeasurements },
  fetch: Fetch,
): Promise<void> {
  const url = env.RENDER_CALLBACK_URL;
  const secret = env.RENDER_CALLBACK_SECRET;
  if (!url || !secret) throw new Error("RENDER_CALLBACK_URL and RENDER_CALLBACK_SECRET are required");
  const body = JSON.stringify(payload);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-render-signature": signRenderCallback(secret, body) },
    body,
  });
  // 409 = the site already moved on (a newer run); not this run's failure.
  if (!res.ok && res.status !== 409) throw new Error(`render callback failed: HTTP ${res.status}`);
}

export async function runCiRender({
  code,
  renderId,
  env,
  workDir,
  render,
  prepareAd,
  measure,
  fetch = globalThis.fetch,
}: {
  code: string;
  renderId: string;
  env: Env;
  workDir: string;
  render: RenderFn;
  /** Ad-style videos: cut-outs and in-between frames (motion.py). Optional: stills are used without it. */
  prepareAd?: (a: { imagesDir: string; propsPath: string }) => Promise<void>;
  /** Step 12: QA measurements of the MP4 (spec, silences, black/frozen frames); optional. */
  measure?: (videoPath: string, wavPath: string) => Promise<QaMeasurements>;
  fetch?: Fetch;
}): Promise<{ durationSec: number; measured: boolean }> {
  const creds = r2CredentialsFromEnv(env);
  if (!creds) throw new Error("R2 settings are missing");
  if (!/^[A-Z0-9]{3,8}$/.test(code)) throw new Error("invalid video code");
  const keys = videoRenderKeys(code);
  try {
    const manifest = RenderManifestSchema.parse(JSON.parse((await r2Get(creds, keys.manifest, fetch)).toString("utf8")));
    if (manifest.code !== code || manifest.renderId !== renderId) throw new Error("the manifest belongs to another render run");
    const imagesDir = join(workDir, "images");
    const thumbsDir = join(workDir, "thumbs");
    mkdirSync(imagesDir, { recursive: true });
    const propsPath = join(workDir, "render.json");
    const audioPath = join(workDir, "voice.wav");
    const outPath = join(workDir, "video.mp4");
    writeFileSync(propsPath, JSON.stringify(manifest.props));
    writeFileSync(audioPath, await r2Get(creds, manifest.voiceKey, fetch));
    for (const [i, key] of manifest.backdropKeys.entries()) {
      if (key) writeFileSync(join(imagesDir, `backdrop-${i}.jpg`), await r2Get(creds, key, fetch));
    }
    for (const [i, scene] of manifest.props.scenes.entries()) {
      if (!scene.productImage) continue;
      const img = await fetchProductImage(scene.productImage, fetch);
      if (img) writeFileSync(join(imagesDir, `product-${i}.jpg`), img);
      else console.warn(`scene ${i + 1}: product image unavailable, using the icon`);
    }
    if (manifest.ad) {
      for (const id of manifest.ad.frames) writeFileSync(join(imagesDir, `ad-${id}.jpg`), await r2Get(creds, keys.adFrame(id), fetch));
      if (manifest.ad.clip) writeFileSync(join(imagesDir, "ad-clip.mp4"), await r2Get(creds, keys.adClip, fetch));
      if (prepareAd) {
        try {
          await prepareAd({ imagesDir, propsPath });
        } catch (e) {
          console.warn(`ad motion failed, using still pictures: ${redact(e instanceof Error ? e.message : String(e), env)}`);
        }
      }
    }
    const r = await render({ propsPath, audioPath, outPath, imagesDir, thumbsDir });
    // Everything is rendered before the first upload; the MP4 (the largest, most likely to fail)
    // goes first so a failed upload never leaves new thumbnails next to an old video.
    const cover = readFileSync(join(thumbsDir, "cover.jpg"));
    const og = readFileSync(join(thumbsDir, "og.jpg"));
    await r2Put(creds, keys.video, readFileSync(outPath), "video/mp4", fetch);
    await r2Put(creds, keys.cover, cover, "image/jpeg", fetch);
    await r2Put(creds, keys.og, og, "image/jpeg", fetch);
    const durationSec = Math.ceil(r.durationInFrames / r.fps);
    // A failed measurement must not lose a good render: QA then reports it as not checked.
    let measurements: QaMeasurements | undefined;
    if (measure) {
      try {
        measurements = await measure(outPath, join(workDir, "qa.wav"));
      } catch (e) {
        console.warn(`QA measurement failed: ${redact(e instanceof Error ? e.message : String(e), env)}`);
      }
    }
    await sendCallback(env, { code, renderId, ok: true, durationSec, ...(measurements ? { measurements } : {}) }, fetch);
    return { durationSec, measured: Boolean(measurements) };
  } catch (e) {
    const message = redact(e instanceof Error ? e.message : String(e), env);
    await sendCallback(env, { code, renderId, ok: false, error: message }, fetch).catch(() => undefined);
    throw e;
  }
}
