// Ad-style videos: the script's checks, its footage searches and the render props (pure).
import { describe, expect, it } from "vitest";
import { AD_SCENES, AD_SHOTS, AD_SHOT_STEPS, AdPlanSchema, adActionIssue, adClipPrompt, adPlanHash, adScriptIssues, type AdPlan } from "./video-ad";
import { RenderPropsSchema, buildRenderProps } from "./video-render";
import { AD_OUTRO_TEXT } from "./video-style";
import type { VideoScript, VideoVoice } from "./videos";

const moment = "She presses a plain paper towel onto the counter";
const shot = (query = "wiping table with paper towel", show = "table/counter") => ({ queries: [query], show: [show], picture: "A white paper towel soaking up a spill on a wooden table" });
const plan = (over: Partial<AdPlan> = {}): AdPlan => ({ shots: AD_SHOT_STEPS.map(() => shot()), clipAction: moment, ...over });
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
  it("a kind of thing in a product name is not a brand, the brand next to it is", () => {
    const product = ["Philips Lint 보풀제거기", "Samsung USB C타입 이어폰", "데니브 SUV 앞유리 커버"];
    for (const text of ["Lint on a grey sweater", "A usb cable on a desk", "A large suv with a frosted windshield", "Fabric pills on a wool coat"]) expect(adActionIssue(text, product)).toBeNull();
    for (const text of ["A philips shaver", "A samsung cable", "Pills on a table"]) expect(adActionIssue(text, product)).not.toBeNull();
  });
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

describe("the footage searches of a script", () => {
  it("every scene but the last looks for footage, in the story's order", () => {
    expect(AD_SCENES.slice(0, AD_SHOTS).map((x) => x.step)).toEqual([...AD_SHOT_STEPS]);
    expect(AD_SCENES).toHaveLength(AD_SHOTS + 1);
  });
  it("refuses searches with a brand, a child, a number or the product's own name", () => {
    for (const bad of [shot("child eating soup"), shot("table with 3 cups"), shot("Gachi paper towel"), shot("wiping table", "table/logo")]) {
      expect(adScriptIssues(script({ ad: plan({ shots: [bad, ...plan().shots!.slice(1)] }) }), names).join()).toMatch(/shots\.hook/);
    }
  });
  it("a script of the AI-picture days still opens, but needs a new script to be an ad", () => {
    const old = AdPlanSchema.parse({ person: "woman_30s", place: "kitchen", cover: moment, frames: Array(7).fill(moment), useLoop: true });
    expect(old).toEqual({});
    expect(adScriptIssues(script({ ad: old }), names).join()).toMatch(/검색어/);
  });
  it("the clip prompt keeps faces, brands and text out", () => {
    expect(adClipPrompt(plan())).toMatch(/^She presses .*no face .*No text/);
    expect(adClipPrompt({})).toBeNull();
  });
  it("scenes may have people but no child, and no red liquid", () => {
    for (const [picture, why] of [["A child wiping a wooden kitchen table", /쓸 수 없는 낱말/], ["Red soup spilled over a white kitchen counter", /피처럼/]] as const)
      expect(adScriptIssues(script({ ad: plan({ shots: [{ ...shot(), picture }, ...plan().shots!.slice(1)] }) }), names).join()).toMatch(why);
    expect(adScriptIssues(script({ ad: plan({ shots: [{ ...shot(), picture: "A woman scraping ice off a frozen windshield" }, ...plan().shots!.slice(1)] }) }), names)).toEqual([]);
    expect(adScriptIssues(script({ ad: plan({ shots: [{ ...shot(), picture: "A red kettle on a white kitchen counter" }, ...plan().shots!.slice(1)] }) }), names)).toEqual([]);
  });
  it("the hash changes with the searches", () => expect(adPlanHash(plan())).not.toBe(adPlanHash(plan({ shots: AD_SHOT_STEPS.map(() => shot("mopping floor")) }))));
});

describe("render props of an ad", () => {
  const voice: VideoVoice = {
    voice: "v",
    sampleRate: 24000,
    totalMs: 18000,
    scenes: Array.from({ length: 7 }, (_, index) => ({ index, startMs: index * 2500, durationMs: 2200 })),
    outro: { startMs: 18300, durationMs: 3400 },
  };
  it("carries the staged scenes only for an ad style with a shot list; shot sentences never reach the template", () => {
    const ad = buildRenderProps({ code: "K7P", script: script(), voice, style: "ad_b", clipScene: 4 });
    expect(ad.ad).toEqual({ staged: 6, clipScene: 4 });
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
