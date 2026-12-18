// Step 11-3: render input for the Remotion template, built from the script and the voice timing.
import { describe, expect, it } from "vitest";
import { DISCLOSURE_TEXT } from "./disclosure";
import {
  DISCLOSURE_MIN_MS,
  END_CARD_MS,
  RENDER_FPS,
  RenderPropsSchema,
  SUBTITLE_MAX_CHARS,
  buildRenderProps,
  isCoupangImageUrl,
  splitSubtitles,
} from "./video-render";
import { VideoStateError, type VideoScript, type VideoVoice } from "./videos";

const script: VideoScript = {
  hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요",
  scenes: [
    { kind: "intro", narration: "손이 편한 위생장갑 고를 때 뭘 봐야 할지 헷갈리시죠? 쓰임새에 따라 맞는 게 달라요.", caption: "손이 편한 위생장갑" },
    { kind: "product", productId: 1, narration: "먼저 코멧 위생장갑은 착용감을 우선하는 분께 잘 맞아요.", caption: "코멧 위생장갑" },
    { kind: "product", productId: 2, narration: "튼튼한 느낌을 중시하는 분이라면 브릭글로 도톰형이 좋아요.", caption: "브릭글로 도톰형" },
    { kind: "compare", narration: "두께와 질감을 먼저 보세요.", caption: "두께와 질감" },
    { kind: "summary", narration: "정리하면 두께와 질감이랑 포장 방식부터 보시면 돼요.", caption: "두께·포장 확인" },
  ],
};

const voice: VideoVoice = {
  voice: "ko-KR-Chirp3-HD-Orus",
  sampleRate: 24000,
  totalMs: 30_000,
  scenes: [
    { index: 0, startMs: 0, durationMs: 7000 },
    { index: 1, startMs: 7300, durationMs: 6000 },
    { index: 2, startMs: 13600, durationMs: 6000 },
    { index: 3, startMs: 19900, durationMs: 4000 },
    { index: 4, startMs: 24200, durationMs: 5800 },
  ],
};

describe("splitSubtitles", () => {
  it("breaks narration into short lines at word boundaries and spreads them over the scene by length", () => {
    const lines = splitSubtitles("손이 편한 위생장갑 고를 때 뭘 봐야 할지 헷갈리시죠? 쓰임새에 따라 맞는 게 달라요.", 1000, 7000);
    for (const l of lines) expect([...l.text].length).toBeLessThanOrEqual(SUBTITLE_MAX_CHARS);
    expect(SUBTITLE_MAX_CHARS).toBe(14);
    expect(lines.map((l) => l.text).join(" ")).toBe("손이 편한 위생장갑 고를 때 뭘 봐야 할지 헷갈리시죠? 쓰임새에 따라 맞는 게 달라요.");
    expect(lines[0]!.startMs).toBe(1000);
    // Back to back, covering the whole scene.
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.startMs).toBe(lines[i - 1]!.startMs + lines[i - 1]!.durationMs);
    const last = lines.at(-1)!;
    expect(last.startMs + last.durationMs).toBe(8000);
  });

  it("starts a new line after a sentence end", () => {
    const lines = splitSubtitles("짧아요. 이것도 짧아요.", 0, 2000);
    expect(lines.map((l) => l.text)).toEqual(["짧아요.", "이것도 짧아요."]);
  });
});

describe("buildRenderProps", () => {
  it("lays out scenes on the voice timeline, adds the end card and fixes the disclosure from the template constant", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice });
    expect(RenderPropsSchema.parse(props)).toEqual(props);
    expect(props).toMatchObject({ code: "9TJ", hook: script.hook, fps: RENDER_FPS, width: 1080, height: 1920, voiceMs: 30_000 });
    // The end card shows where to type the code, and the direct landing address.
    expect(props.siteHost).toBe("cashpick.kr");
    expect(RenderPropsSchema.safeParse({ ...props, siteHost: "https://evil.example/x" }).success).toBe(false);
    expect(props.disclosure).toBe(DISCLOSURE_TEXT);
    expect(props.disclosureMs).toBeGreaterThanOrEqual(DISCLOSURE_MIN_MS);
    expect(DISCLOSURE_MIN_MS).toBeGreaterThanOrEqual(3000);
    expect(props.endCardMs).toBe(END_CARD_MS);
    expect(props.durationInFrames).toBe(Math.ceil(((30_000 + END_CARD_MS) / 1000) * RENDER_FPS));
    expect(props.scenes.map((s) => [s.kind, s.startMs, s.durationMs])).toEqual([
      ["intro", 0, 7000],
      ["product", 7300, 6000],
      ["product", 13600, 6000],
      ["compare", 19900, 4000],
      ["summary", 24200, 5800],
    ]);
    expect(props.scenes[1]!.caption).toBe("코멧 위생장갑");
    // A graphic per scene, picked from its words (step 11-3: no product photos yet).
    expect(props.scenes.map((s) => s.icon)).toEqual(["search", "hand", "layers", "layers", "list-checks"]);
    // An AI mood background per scene (a space, never the product); neighbours differ.
    for (const sc of props.scenes) expect(sc.backdrop).toMatch(/^Cinematic photo of .*no products$/);
    for (let i = 1; i < props.scenes.length; i++) expect(props.scenes[i]!.backdrop).not.toBe(props.scenes[i - 1]!.backdrop);
    expect(props.scenes[1]!.subtitles.length).toBeGreaterThan(0);
  });

  it("has no price or product id in the render input", () => {
    const json = JSON.stringify(buildRenderProps({ code: "9TJ", script, voice }));
    expect(json).not.toMatch(/price|productId|원"/i);
  });

  it("refuses a voice that does not match the script or a video longer than 60 seconds", () => {
    expect(() => buildRenderProps({ code: "9TJ", script, voice: { ...voice, scenes: voice.scenes.slice(0, 3) } })).toThrow(VideoStateError);
    expect(() => buildRenderProps({ code: "9TJ", script, voice: { ...voice, totalMs: 58_000 } })).toThrow(VideoStateError);
  });

  it("rejects a hand-made render input that carries a price anywhere on screen (videos outlive prices)", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice });
    const withHook = { ...props, hook: "지금 39,900원" };
    const withCaption = { ...props, scenes: props.scenes.map((s, i) => (i === 1 ? { ...s, caption: "3만 원대" } : s)) };
    const withSubtitle = {
      ...props,
      scenes: props.scenes.map((s, i) => (i === 2 ? { ...s, subtitles: [{ ...s.subtitles[0]!, text: "단돈 9천원" }] } : s)),
    };
    for (const bad of [withHook, withCaption, withSubtitle]) expect(RenderPropsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a hand-made backdrop prompt that is not one of the fixed ones", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice });
    const bad = { ...props, scenes: props.scenes.map((s, i) => (i === 1 ? { ...s, backdrop: s.backdrop.replace("Cinematic photo of ", "Cinematic photo of BrandX gloves and ") } : s)) };
    expect(RenderPropsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a disclosure other than the fixed text", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice });
    expect(RenderPropsSchema.safeParse({ ...props, disclosure: "광고" }).success).toBe(false);
  });
});

describe("product images (step 11-3d, Coupang Partners written answer)", () => {
  const IMG1 = "https://ads-partners.coupang.com/image1/abc.jpg";
  const IMG2 = "https://thumbnail6.coupangcdn.com/thumbnails/remote/492x492ex/image/a.jpg";

  it("accepts only https image URLs from Coupang's own hosts", () => {
    expect(isCoupangImageUrl(IMG1)).toBe(true);
    expect(isCoupangImageUrl(IMG2)).toBe(true);
    expect(isCoupangImageUrl("https://img3c.coupangcdn.com/x.png")).toBe(true);
    for (const bad of [
      "http://ads-partners.coupang.com/x.jpg",
      "https://coupangcdn.com.evil.example/x.jpg",
      "https://evilcoupangcdn.com/x.jpg",
      "https://example.com/x.jpg",
      "https://www.coupang.com/vp/products/1",
      "https://user:pw@image1.coupangcdn.com/x.jpg",
      "https://image1.coupangcdn.com:8443/x.jpg",
      "not a url",
    ]) {
      expect(isCoupangImageUrl(bad), bad).toBe(false);
    }
  });

  it("puts each product's image on its own scene only", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice, productImages: { 1: IMG1, 2: IMG2, 99: IMG1 } });
    expect(props.scenes.map((s) => s.productImage ?? null)).toEqual([null, IMG1, IMG2, null, null]);
    // Still no product id or price in the render input.
    expect(JSON.stringify(props)).not.toMatch(/productId|price/i);
  });

  it("skips a product without an image and refuses a non-Coupang URL in a hand-made render input", () => {
    const props = buildRenderProps({ code: "9TJ", script, voice, productImages: { 2: IMG2 } });
    expect(props.scenes[1]!.productImage).toBeUndefined();
    const bad = structuredClone(props);
    bad.scenes[2]!.productImage = "https://example.com/x.jpg";
    expect(RenderPropsSchema.safeParse(bad).success).toBe(false);
  });
});
