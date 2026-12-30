// Ad-style videos: shot checks, frame order and prompts (pure).
import { describe, expect, it } from "vitest";
import { AD_FRAMES, AD_IMAGE_RULES, AD_MAX_FRAMES, AD_SCENES, adActionIssue, adFramePrompt, adFrameSpecs, adPlanHash, adScriptIssues, type AdPlan } from "./video-ad";
import { RenderPropsSchema, buildRenderProps } from "./video-render";
import { AD_OUTRO_TEXT } from "./video-style";
import type { VideoScript, VideoVoice } from "./videos";

const moment = "She presses a plain paper towel onto the counter";
const plan = (): AdPlan => ({ person: "woman_30s", place: "kitchen", cover: "She looks at the camera with a surprised face", frames: AD_FRAMES.map(() => moment), useLoop: true });
const script = (over: Partial<VideoScript> = {}): VideoScript => ({
  hook: "국물 쏟고 당황했다면",
  scenes: [
    { kind: "intro", narration: "국물 쏟았는데 뭘로 닦죠?", caption: "앗, 쏟았다" },
    { kind: "compare", narration: "국물은 흐르고, 기름은 튀고", caption: "국물은 흐르고" },
    { kind: "compare", narration: "행주는 매번 빨아 쓰기 번거롭고", caption: "빨아 쓰기 번거롭고" },
    { kind: "compare", narration: "당황하지 말고 한 장 톡!", caption: "한 장 톡!" },
    { kind: "compare", narration: "쓱쓱 닦고 버리면 끝!", caption: "닦고 버리면 끝!" },
    { kind: "product", productId: 1, narration: "그럴 땐, 모나리자 다용도!", caption: "모나리자 다용도" },
    { kind: "summary", narration: "넉넉해서 오래 써요.", caption: "넉넉한 묶음" },
  ],
  ad: plan(),
  ...over,
});
const names = { productNames: ["모나리자 다용도", "Gachi 가치생활 롤형"], spokenNames: { 1: "모나리자 다용도" }, facts: ["모나리자 다용도 250매, 12롤", "키친타월 고르는 법"] };

describe("adActionIssue", () => {
  it("accepts a plain English action", () => expect(adActionIssue(moment, names.productNames)).toBeNull());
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
    s.scenes[5]!.narration = "그럴 땐 이게 편해요.";
    expect(adScriptIssues(s, names).join()).toMatch(/모나리자 다용도/);
  });
  const issuesOf = (narration: string, caption = "짧은 글") => {
    const s = script();
    s.scenes[6] = { kind: "summary", narration, caption };
    return adScriptIssues(s, names).join("\n");
  };
  it.each(["써본 사람은 알죠", "써 본 결과 만족", "써봐서 알아요", "사용해본 결과", "저도 이걸로 바꿨어요", "우리 집은 이걸로 정착", "재구매했어요", "별점 만점", "써보고 반했어요", "매일 쓰고 있어요", "저는 매일 써요", "한 달째 쓰는 중", "제 인생템이에요", "저희 집은 이거예요"])(
    "refuses a made-up review: %s",
    (t) => expect(issuesOf(t)).toMatch(/써 본 것처럼/),
  );
  it.each(["반값 구성이에요", "절반 가격이에요", "커피 한 잔 값이에요", "최저가예요", "정말 저렴해요", "가성비 좋아요", "참 싸요"])("refuses price talk: %s", (t) => expect(issuesOf(t)).toMatch(/가격이 싸다/));
  it.each(["흡수가 두 배예요", "열두 롤이나 들었어요", "이백오십 매예요", "서른 롤이에요", "수백 장이에요", "세 겹이에요"])("refuses quantities in words: %s", (t) => expect(issuesOf(t)).toMatch(/한글로 쓰지/));
  it("a number keeps the unit it has in the product name", () => {
    expect(issuesOf("250롤씩 12매예요.")).toMatch(/250롤.*\n.*12매/);
    expect(issuesOf("250매로 12개월 써요.")).toMatch(/12개월/);
    expect(issuesOf("250매씩 12롤이라 넉넉해요.", "250매 × 12롤")).toBe("");
  });
  it.each(["한번 써보세요.", "온도 조절이 쉬워요.", "우리 집 주방에 두기 좋아요.", "한 장이면 돼요.", "아직도 행주만 쓰고 있나요?", "이제 네모난 통에 담아요.", "두 손이 가벼워요.", "쌓이고 쌓여도 괜찮아요."])("lets plain talk through: %s", (t) => expect(issuesOf(t)).toBe(""));
  it("refuses fake reviews, another scene order, long screen text and a long narration", () => {
    const s = script();
    s.scenes[3]!.narration = "제가 써봤는데 두께가 좋아요.";
    s.scenes[1]!.caption = "행주는 매번 빨아서 말려 쓰기가 너무 번거롭고";
    [s.scenes[5], s.scenes[6]] = [s.scenes[6]!, s.scenes[5]!];
    s.scenes[2]!.narration = "한 장 톡 뜯어서 ".repeat(22);
    const issues = adScriptIssues(s, names).join("\n");
    for (const why of [/써 본 것처럼/, /순서/, /장면 2 caption/, /전체 내레이션/]) expect(issues).toMatch(why);
  });
  it("the product's name must not come before the reveal", () => {
    const s = script();
    s.scenes[3]!.narration = "이럴 땐 모나리자 다용도 한 장!";
    expect(adScriptIssues(s, names).join()).toMatch(/장면 4.*미리/);
  });
  it("a script without a shot list is not an ad script", () => expect(adScriptIssues(script({ ad: undefined }), names)).toHaveLength(1));
});

describe("the unbroken take", () => {
  it("every staged scene starts on the picture the last one ended on", () => {
    const staged = AD_SCENES.filter((x) => x.frames.length > 0);
    expect(staged[0]!.frames[0]).toBe("cover");
    for (let i = 1; i < staged.length; i++) expect(staged[i]!.frames[0]).toBe(staged[i - 1]!.frames.at(-1));
    expect(new Set(staged.flatMap((x) => x.frames))).toEqual(new Set(["cover", ...AD_FRAMES]));
  });
  it("each moment is drawn from the first picture and the moment before it", () => {
    const specs = adFrameSpecs(plan());
    expect(specs).toHaveLength(AD_MAX_FRAMES);
    expect(specs.map((x) => [x.id, x.from])).toEqual([
      ["shock", []],
      ["worse", ["shock"]],
      ["oldWay", ["shock", "worse"]],
      ["pick", ["shock", "oldWay"]],
      ["use", ["shock", "pick"]],
      ["useMore", ["shock", "use"]],
      ["done", ["shock", "useMore"]],
      ["cover", ["shock"]],
    ]);
  });
  it("every prompt carries the no-brand, no-text rules", () => {
    for (const n of [0, 1, 2]) for (const face of [false, true]) expect(adFramePrompt(plan(), moment, n, face)).toContain(AD_IMAGE_RULES);
  });
  it("the soft-paper rule is sent only when the action has such a thing in it", () => {
    expect(adFramePrompt(plan(), moment, 2)).toMatch(/thin and soft/);
    expect(adFramePrompt(plan(), "She stares at the counter with both hands raised", 0)).not.toMatch(/thin and soft|towel/);
    expect(adFramePrompt(plan(), "She wipes the counter with a yellow sponge", 2)).not.toMatch(/thin and soft/);
  });
  it("the hash changes with the shot list", () => expect(adPlanHash(plan())).not.toBe(adPlanHash({ ...plan(), person: "man_50s" })));
});

describe("render props of an ad", () => {
  const voice: VideoVoice = {
    voice: "v",
    sampleRate: 24000,
    totalMs: 18000,
    scenes: Array.from({ length: 7 }, (_, index) => ({ index, startMs: index * 2500, durationMs: 2200 })),
    outro: { startMs: 18300, durationMs: 3400 },
  };
  it("carries the picture moves only for an ad style with a shot list; shot sentences never reach the template", () => {
    const ad = buildRenderProps({ code: "K7P", script: script(), voice, style: "ad_b", clipScene: 4 });
    expect(ad.ad?.clipScene).toBe(4);
    expect(ad.ad?.moves.map((m) => m.frames)).toEqual(AD_SCENES.map((x) => x.frames));
    expect(ad.ad?.moves.map((m) => m.loop)).toEqual([false, false, false, false, true, false, false]);
    expect(JSON.stringify(ad)).not.toContain("paper towel");
    expect(buildRenderProps({ code: "K7P", script: script(), voice }).ad).toBeUndefined();
    expect(buildRenderProps({ code: "K7P", script: script({ ad: undefined }), voice, style: "ad_a" }).ad).toBeUndefined();
  });
  it("always ends on the comparison line, in full, whatever the look", () => {
    for (const style of ["ad_a", "classic"] as const) {
      const p = buildRenderProps({ code: "K7P", script: script(), voice, style });
      expect(p.outro?.text).toBe(AD_OUTRO_TEXT);
      expect(p.voiceMs + p.endCardMs).toBeGreaterThan(18300 + 3400);
    }
    expect(() => buildRenderProps({ code: "K7P", script: script(), voice: { ...voice, outro: undefined }, style: "ad_a" })).toThrow(/비교 안내/);
    const p = buildRenderProps({ code: "K7P", script: script(), voice, style: "ad_a" });
    expect(RenderPropsSchema.safeParse({ ...p, outro: undefined }).success).toBe(false);
    expect(RenderPropsSchema.safeParse({ ...p, outro: { ...p.outro, text: "다른 말" } }).success).toBe(false);
  });
});
