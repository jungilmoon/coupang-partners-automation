// Step 11-3b: the GitHub Actions render flow with a fake R2, a fake site and a fake renderer.
import { buildRenderProps, verifyRenderCallback, type VideoScript, type VideoVoice, AD_OUTRO_TEXT } from "@repo/content";
import { mkdtempSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fetchProductImage, fetchStockClip, redact, runCiRender, type RenderFn } from "./ci-core";

const env = {
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_ACCESS_KEY_ID: "AKIDTEST1234",
  R2_SECRET_ACCESS_KEY: "r2-secret-value-xyz",
  R2_BUCKET: "cashpick-media",
  RENDER_CALLBACK_URL: "https://cashpick.kr/api/render-callback",
  RENDER_CALLBACK_SECRET: "callback-secret-abc",
};
const script: VideoScript = {
  hook: "에어프라이어 고르기 전에",
  scenes: [
    { kind: "intro", narration: "처음 사는 분을 위해 정리했어요.", caption: "고르기 전에" },
    { kind: "product", productId: 1, narration: "손질이 쉬워요.", caption: "손질 쉬움" },
    { kind: "product", productId: 2, narration: "용량이 넉넉해요.", caption: "넉넉한 용량" },
    { kind: "compare", narration: "둘을 비교해 볼게요.", caption: "비교" },
    { kind: "summary", narration: "쓰임새부터 정하세요.", caption: "쓰임새부터" },
  ],
};
const voice: VideoVoice = {
  voice: "ko-KR-Chirp3-HD-Orus",
  sampleRate: 24000,
  totalMs: 5 * 3300 - 300,
  scenes: Array.from({ length: 5 }, (_, index) => ({ index, startMs: index * 3300, durationMs: 3000 })),
};
const props = buildRenderProps({ code: "K7P", script, voice });

function fakeWorld(manifest: unknown, { site = 200 }: { site?: number } = {}) {
  const puts = new Map<string, { type: string; size: number }>();
  const callbacks: { body: string; sig: string }[] = [];
  const objects: Record<string, Buffer> = {
    "videos/K7P/render.json": Buffer.from(JSON.stringify(manifest)),
    "videos/K7P/voice.wav": Buffer.from("RIFF"),
    "videos/K7P/ad-scene-3.jpg": Buffer.from([0xff, 0xd8]),
    "videos/K7P/backdrop-0.jpg": Buffer.from([0xff, 0xd8]),
  };
  const fetch = async (url: string, init?: RequestInit) => {
    if (url === env.RENDER_CALLBACK_URL) {
      callbacks.push({ body: String(init?.body), sig: (init?.headers as Record<string, string>)["x-render-signature"]! });
      return new Response("{}", { status: site });
    }
    const key = decodeURIComponent(new URL(url).pathname.replace(`/${env.R2_BUCKET}/`, ""));
    expect((init?.headers as Record<string, string>).authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    if (init?.method === "PUT") {
      puts.set(key, { type: (init.headers as Record<string, string>)["content-type"]!, size: (init.body as Uint8Array).length });
      return new Response(null, { status: 200 });
    }
    const obj = objects[key];
    return obj ? new Response(new Uint8Array(obj), { status: 200 }) : new Response("", { status: 404 });
  };
  return { fetch, puts, callbacks };
}

const fakeRender: RenderFn = async ({ outPath, thumbsDir, imagesDir }) => {
  mkdirSync(thumbsDir, { recursive: true });
  writeFileSync(outPath, Buffer.alloc(100));
  writeFileSync(join(thumbsDir, "cover.jpg"), Buffer.alloc(10));
  writeFileSync(join(thumbsDir, "og.jpg"), Buffer.alloc(8));
  expect(imagesDir).toBeTruthy();
  return { durationInFrames: 600, fps: 30 };
};
const workDir = () => mkdtempSync(join(tmpdir(), "ci-test-"));

describe("runCiRender", () => {
  const manifest = {
    renderId: "run-1",
    code: "K7P",
    props,
    voiceKey: "videos/K7P/voice.wav",
    backdropKeys: ["videos/K7P/backdrop-0.jpg", null, null, null, null],
  };

  it("downloads the inputs, uploads MP4 and thumbnails, and reports success with a valid signature", async () => {
    const w = fakeWorld(manifest);
    expect(await runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: fakeRender, fetch: w.fetch })).toEqual({ durationSec: 20, measured: false });
    expect(Object.fromEntries(w.puts)).toEqual({
      "videos/K7P/cover.jpg": { type: "image/jpeg", size: 10 },
      "videos/K7P/og.jpg": { type: "image/jpeg", size: 8 },
      "videos/K7P/video.mp4": { type: "video/mp4", size: 100 },
    });
    const [cb] = w.callbacks;
    expect(JSON.parse(cb!.body)).toEqual({ code: "K7P", renderId: "run-1", ok: true, durationSec: 20 });
    expect(verifyRenderCallback(env.RENDER_CALLBACK_SECRET, cb!.body, cb!.sig)).toBe(true);
  });

  it("downloads the footage and the other products for this run; a missing clip still renders", async () => {
    const f = (id: number) => ({ id: String(id), link: `https://cdn.coverr.co/videos/a-${id}/1080p.mp4`, page: `https://coverr.co/videos/a-${id}`, title: "A", startSec: 1 });
    const other = "https://ads-partners.coupang.com/image1/b.jpg";
    const w = fakeWorld({
      ...manifest,
      props: { ...props, outro: { text: AD_OUTRO_TEXT, startMs: props.voiceMs + 300, durationMs: 2000 }, ad: { staged: 6, clipScene: null } },
      ad: { footage: [f(1), f(1), f(2), null, null, null], pictures: [3, 4], clip: false, others: [other] },
    });
    let asked = 0;
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom")]);
    const fetch = async (url: string, init?: RequestInit) => {
      if (url === f(1).link) { asked++; expect(init?.headers).toBeUndefined(); return new Response(new Uint8Array(mp4)); }
      if (url === f(2).link) return new Response("", { status: 404 });
      if (url === other) return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } });
      return w.fetch(url, init);
    };
    let files: string[] = [];
    await runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: fakeRender, fetch, prepareAd: async ({ imagesDir, footage }) => {
      files = readdirSync(imagesDir).filter((n) => !n.startsWith("backdrop"));
      expect(footage[0]?.startSec).toBe(1);
      mkdirSync(join(imagesDir, "ad-0"));
      writeFileSync(join(imagesDir, "ad-0", "000.jpg"), "x");
    } });
    expect(files.sort()).toEqual(["other-photo-0.jpg", "still-3.jpg", "stock-0.mp4", "stock-1.mp4"]);
    expect(asked).toBe(1);
    expect(JSON.parse(w.callbacks[0]!.body)).toMatchObject({ ok: true, footage: [{ page: f(1).page, title: "A" }] });
  });

  it("a failed preparation fails the run instead of making the old look", async () => {
    const w = fakeWorld({ ...manifest, props: { ...props, outro: { text: AD_OUTRO_TEXT, startMs: props.voiceMs + 300, durationMs: 2000 }, ad: { staged: 6, clipScene: null } }, ad: { footage: Array(6).fill(null), others: [], clip: false } });
    await runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: fakeRender, fetch: w.fetch, prepareAd: async () => Promise.reject(new Error("no python")) }).catch(() => undefined);
    expect(JSON.parse(w.callbacks[0]!.body)).toMatchObject({ ok: false, error: expect.stringContaining("no python") });
  });

  it("takes clips from the stock host only, and only real MP4s", async () => {
    const page = async () => new Response("<html>", { status: 200 });
    expect(await fetchStockClip("https://cdn.coverr.co/videos/a-1/1080p.mp4", page)).toBeNull();
    let sent = false;
    expect(await fetchStockClip("https://example.com/1.mp4", async () => { sent = true; return new Response(""); })).toBeNull();
    expect(sent).toBe(false);
  });

  it("sends the QA measurements with a successful render, and still reports success if measuring fails", async () => {
    const m = { width: 1080, height: 1920, fps: 30, durationSec: 20, hasAudio: true, meanDb: -20, silences: [], blackRanges: [], frozenRanges: [] };
    const w = fakeWorld(manifest);
    await runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: fakeRender, measure: async () => m, fetch: w.fetch });
    expect(JSON.parse(w.callbacks[0]!.body)).toEqual({ code: "K7P", renderId: "run-1", ok: true, durationSec: 20, measurements: m });
    const w2 = fakeWorld(manifest);
    const r = await runCiRender({
      code: "K7P",
      renderId: "run-1",
      env,
      workDir: workDir(),
      render: fakeRender,
      measure: async () => {
        throw new Error("ffprobe missing");
      },
      fetch: w2.fetch,
    });
    expect(r.measured).toBe(false);
    expect(JSON.parse(w2.callbacks[0]!.body)).toEqual({ code: "K7P", renderId: "run-1", ok: true, durationSec: 20 });
  });

  it("refuses a manifest from another run and reports the failure without uploading", async () => {
    const w = fakeWorld(manifest);
    await expect(runCiRender({ code: "K7P", renderId: "run-2", env, workDir: workDir(), render: fakeRender, fetch: w.fetch })).rejects.toThrow(/another render run/);
    expect(w.puts.size).toBe(0);
    expect(JSON.parse(w.callbacks[0]!.body)).toMatchObject({ ok: false, renderId: "run-2" });
  });

  it("reports a render crash with the secrets removed", async () => {
    const w = fakeWorld(manifest);
    const crash: RenderFn = async () => {
      throw new Error(`chrome died near ${env.R2_SECRET_ACCESS_KEY}`);
    };
    await expect(runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: crash, fetch: w.fetch })).rejects.toThrow();
    const body = JSON.parse(w.callbacks[0]!.body);
    expect(body.ok).toBe(false);
    expect(body.error).toContain("chrome died");
    expect(body.error).not.toContain(env.R2_SECRET_ACCESS_KEY);
  });

  it("rejects a manifest that fails the render schema (e.g. a price on screen)", async () => {
    const bad = { ...manifest, props: { ...props, hook: "지금 29,900원" } };
    const w = fakeWorld(bad);
    await expect(runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render: fakeRender, fetch: w.fetch })).rejects.toThrow();
    expect(w.puts.size).toBe(0);
  });

  it("redacts signed URLs and secrets", () => {
    expect(redact("GET ...?X-Amz-Signature=abcdef0123 failed", env)).toBe("GET ...?X-Amz-Signature=[redacted] failed");
    expect(redact(`key ${env.R2_ACCESS_KEY_ID}`, env)).toBe("key [redacted]");
  });
});

describe("product images on GitHub Actions (step 11-3d)", () => {
  const URL1 = "https://ads-partners.coupang.com/image1/a.jpg";
  const jpeg = (url = URL1, type = "image/jpeg") => {
    const r = new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": type } });
    Object.defineProperty(r, "url", { value: url });
    return r;
  };

  it("fetches a Coupang image, following redirects only between Coupang hosts", async () => {
    const CDN = "https://image3.coupangcdn.com/a.jpg";
    const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    expect(await fetchProductImage(URL1, async () => jpeg())).toHaveLength(3);
    expect(await fetchProductImage(URL1, async (u) => (u === URL1 ? redirect(CDN) : jpeg(CDN)))).toHaveLength(3);
    const seen: string[] = [];
    const viaOutside = async (u: string) => {
      seen.push(u);
      return u === URL1 ? redirect("https://example.com/a.jpg") : jpeg();
    };
    expect(await fetchProductImage(URL1, viaOutside)).toBeNull();
    expect(seen).toEqual([URL1]);
    expect(await fetchProductImage(URL1, async () => redirect(URL1))).toBeNull();
    expect(await fetchProductImage("https://example.com/a.jpg", async () => jpeg())).toBeNull();
    expect(await fetchProductImage(URL1, async () => jpeg(URL1, "text/html"))).toBeNull();
    expect(await fetchProductImage(URL1, async () => new Response("", { status: 404 }))).toBeNull();
    const huge = new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(9 * 1024 * 1024) } });
    expect(await fetchProductImage(URL1, async () => huge)).toBeNull();
    expect(
      await fetchProductImage(URL1, async () => {
        throw new Error("network");
      }),
    ).toBeNull();
  });

  it("puts the product image next to the backgrounds for the renderer", async () => {
    const withImage = structuredClone(props);
    withImage.scenes[1]!.productImage = URL1;
    const manifest = { renderId: "run-1", code: "K7P", props: withImage, voiceKey: "videos/K7P/voice.wav", backdropKeys: [null, null, null, null, null] };
    const w = fakeWorld(manifest);
    const fetch = async (url: string, init?: RequestInit) => (url === URL1 ? jpeg() : w.fetch(url, init));
    let files: string[] = [];
    const render: RenderFn = async (a) => {
      files = (await import("node:fs")).readdirSync(a.imagesDir);
      return fakeRender(a);
    };
    await runCiRender({ code: "K7P", renderId: "run-1", env, workDir: workDir(), render, fetch });
    expect(files).toEqual(["product-1.jpg"]);
  });
});
