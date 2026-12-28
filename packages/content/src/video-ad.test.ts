// Ad-style videos: shot checks, frame order and prompts (pure).
import { describe, expect, it } from "vitest";
import { AD_IMAGE_RULES, AD_MAX_FRAMES, adActionIssue, adFramePrompt, adFrameSpecs, adPlanHash, adScriptIssues, type AdPlan } from "./video-ad";
import { buildRenderProps } from "./video-render";
import type { VideoScript, VideoVoice } from "./videos";

const shot = { start: "She presses a plain paper towel onto the counter", end: "She has slid the paper towel to the left", motion: "loop" as const };
const plan = (n = 5, heroScene = 2): AdPlan => ({ person: "woman_30s", place: "kitchen", cover: "She looks at the camera with a surprised face", shots: Array.from({ length: n }, () => shot), heroScene });
const script = (over: Partial<VideoScript> = {}): VideoScript => ({
  hook: "국물 쏟고 당황했다면",
  scenes: [
    { kind: "intro", narration: "국물 쏟았는데 뭘로 닦죠?", caption: "앗, 쏟았다" },
    { kind: "product", productId: 1, narration: "이럴 땐 모나리자 다용도가 편해요.", caption: "모나리자 다용도" },
    { kind: "product", productId: 2, narration: "한 장씩 쓴다면 가치생활 롤형이에요.", caption: "가치생활 롤형" },
    { kind: "compare", narration: "두께부터 살펴보세요.", caption: "두께 확인" },
    { kind: "summary", narration: "쓰는 곳부터 정하면 쉬워요.", caption: "쓰는 곳부터" },
  ],
  ad: plan(),
  ...over,
});
const names = { productNames: ["모나리자 다용도", "Gachi 가치생활 롤형"], spokenNames: { 1: "모나리자 다용도", 2: "가치생활 롤형" } };

describe("adActionIssue", () => {
  it("accepts a plain English action", () => expect(adActionIssue(shot.start, names.productNames)).toBeNull());
  it.each([
    ["그녀가 웃는다", /영어/],
    ["She holds 3 paper towels in her hand", /영어/],
    ["She points at the brand logo on the pack", /brand/],
    ["A child wipes the table with a towel", /child/i],
    ["She holds a Gachi roll in her hand", /gachi/],
    ["She drinks wine on the sofa quietly", /wine/],
  ])("rejects %s", (text, why) => expect(adActionIssue(text, names.productNames)).toMatch(why));
});

describe("adScriptIssues", () => {
  it("passes a good ad script", () => expect(adScriptIssues(script(), names)).toEqual([]));
  it("needs a hook that fits three seconds", () => {
    const s = script();
    s.scenes[0]!.narration = "오늘은 여러분께 주방에서 쓰기 좋은 키친타올을 하나씩 소개해 볼게요.";
    expect(adScriptIssues(s, names).join()).toMatch(/3초/);
  });
  it("needs each product said by its name", () => {
    const s = script();
    s.scenes[1]!.narration = "이럴 땐 이게 편해요.";
    expect(adScriptIssues(s, names).join()).toMatch(/모나리자 다용도/);
  });
  it("refuses fake reviews, a wrong shot count and a bad hero scene", () => {
    const s = script({ ad: plan(6, 0) });
    s.scenes[3]!.narration = "제가 써봤는데 두께가 좋아요.";
    const issues = adScriptIssues(s, names).join("\n");
    expect(issues).toMatch(/써봤/);
    expect(issues).toMatch(/6개가 장면 5개/);
    expect(issues).toMatch(/heroScene/);
  });
  it("a script without a shot list is not an ad script", () => expect(adScriptIssues(script({ ad: undefined }), names)).toHaveLength(1));
});

describe("adFrameSpecs", () => {
  it.each([5, 6, 7])("%i scenes stay within the picture budget, each drawn after its reference", (n) => {
    const specs = adFrameSpecs(plan(n, 3));
    expect(specs.length).toBeLessThanOrEqual(AD_MAX_FRAMES);
    expect(specs[0]).toMatchObject({ id: "0-a", link: "first", from: null });
    const seen = new Set<string>();
    for (const s of specs) {
      if (s.from) expect(seen.has(s.from)).toBe(true);
      seen.add(s.id);
    }
    for (const id of ["cover", "0-b", "3-b", `${n - 1}-a`]) expect(seen.has(id)).toBe(true);
  });
  it("a closing scene with one picture shows its ending", () => {
    const p = plan(7);
    p.shots[6] = { ...shot, end: "She smiles warmly at the camera" };
    expect(adFrameSpecs(p).find((s) => s.id === "6-a")!.action).toBe("She smiles warmly at the camera");
  });
  it("every prompt carries the no-brand, no-text rules", () => {
    for (const s of adFrameSpecs(plan())) expect(adFramePrompt(plan(), s)).toContain(AD_IMAGE_RULES);
  });
  it("the hash changes with the shot list", () => expect(adPlanHash(plan(5))).not.toBe(adPlanHash(plan(6))));
});

describe("render props of an ad", () => {
  const voice: VideoVoice = { voice: "v", sampleRate: 24000, totalMs: 15000, scenes: Array.from({ length: 5 }, (_, index) => ({ index, startMs: index * 3000, durationMs: 2700 })) };
  it("carries the motions only for an ad style with a shot list; shot sentences never reach the template", () => {
    const ad = buildRenderProps({ code: "K7P", script: script(), voice, style: "ad_b", clipScene: 2 });
    expect(ad.ad).toEqual({ motions: Array(5).fill("loop"), clipScene: 2 });
    expect(JSON.stringify(ad)).not.toContain("paper towel");
    expect(buildRenderProps({ code: "K7P", script: script(), voice }).ad).toBeUndefined();
    expect(buildRenderProps({ code: "K7P", script: script({ ad: undefined }), voice, style: "ad_a" }).ad).toBeUndefined();
  });
});
