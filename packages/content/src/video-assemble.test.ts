// Step 11 (free production): the video script is assembled from the published guide's own text,
// without an LLM call. Pure function tests; the DB part is covered in videos.test.ts.
import { describe, expect, it } from "vitest";
import { assembleVideoScript, MAX_ASSEMBLED_PRODUCTS } from "./video-assemble";
import {
  VIDEO_SCRIPT_MAX_SEC,
  VideoScriptError,
  estimateNarrationSec,
  validateVideoScript,
  type VideoScriptInput,
} from "./videos";

function input(productCount: number, over: Partial<VideoScriptInput["post"]> = {}): VideoScriptInput {
  return {
    post: {
      id: 1,
      title: "에어프라이어 고르는 법과 추천 5선",
      summary: "처음 장만하는 분이 쓰임새와 관리 방법을 기준으로 후보를 좁힐 수 있게 정리했습니다. 실제 판매 정보는 상세 페이지에서 확인하세요.",
      criteria: [
        { name: "용량", description: "식구 수에 맞는 크기를 고르세요." },
        { name: "세척", description: "바스켓 분리가 쉬우면 관리가 편합니다." },
        { name: "소음", description: "밤에 쓴다면 작동 소리를 확인하세요." },
      ],
      ...over,
    },
    products: Array.from({ length: productCount }, (_, i) => ({
      productId: 100 + i,
      name: `테스트 에어프라이어 모델${String.fromCharCode(65 + i)} 5L`,
      isRocket: i % 2 === 0,
      bestFor: "혼자 사는 분",
      pros: ["바스켓을 통째로 씻을 수 있습니다.", "조작부가 단순합니다."],
    })),
    references: [],
  };
}

describe("assembleVideoScript", () => {
  it("builds intro → one scene per product in order → summary, and passes validateVideoScript", () => {
    const inp = input(5);
    const script = assembleVideoScript(inp);
    expect(script.scenes.map((s) => s.kind)).toEqual(["intro", "product", "product", "product", "product", "product", "summary"]);
    expect(script.scenes.filter((s) => s.kind === "product").map((s) => s.productId)).toEqual([100, 101, 102, 103, 104]);
    expect(() => validateVideoScript(script, inp)).not.toThrow();
    expect(estimateNarrationSec(script)).toBeLessThanOrEqual(VIDEO_SCRIPT_MAX_SEC);
  });

  it("names products by order, not by number, and uses the guide's bestFor and pros", () => {
    const script = assembleVideoScript(input(2));
    const products = script.scenes.filter((s) => s.kind === "product");
    expect(products[0]!.narration).toContain("첫 번째");
    expect(products[1]!.narration).toContain("두 번째");
    expect(products[0]!.narration).toContain("혼자 사는 분");
    expect(products[0]!.narration).toContain("바스켓을 통째로 씻을 수 있습니다.");
  });

  it("starts from the post title as the hook and the summary as the intro", () => {
    const script = assembleVideoScript(input(3));
    expect(script.hook).toBe("에어프라이어 고르는 법과 추천 5선");
    expect(script.scenes[0]!.narration).toContain("처음 장만하는 분이");
  });

  it("fills up to five scenes with the guide's criteria when there are few products", () => {
    const inp = input(1);
    const script = assembleVideoScript(inp);
    expect(script.scenes.length).toBeGreaterThanOrEqual(5);
    expect(script.scenes.filter((s) => s.kind === "compare").length).toBeGreaterThan(0);
    expect(() => validateVideoScript(script, inp)).not.toThrow();
  });

  it("covers six products in seven scenes (no summary) and refuses more", () => {
    expect(MAX_ASSEMBLED_PRODUCTS).toBe(6);
    const six = input(6);
    const script = assembleVideoScript(six);
    expect(script.scenes).toHaveLength(7);
    expect(script.scenes.filter((s) => s.kind === "product")).toHaveLength(6);
    expect(() => validateVideoScript(script, six)).not.toThrow();
    expect(() => assembleVideoScript(input(7))).toThrow(VideoScriptError);
  });

  it("skips guide sentences with numbers that are not in the title or product names", () => {
    const inp = input(3, { summary: "하루 12시간 켜 두어도 괜찮습니다. 쓰임새를 먼저 정하면 고르기 쉽습니다." });
    const script = assembleVideoScript(inp);
    const text = [script.hook, ...script.scenes.flatMap((s) => [s.narration, s.caption])].join(" ");
    expect(text).not.toContain("12");
    expect(script.scenes[0]!.narration).toContain("쓰임새를 먼저 정하면");
    expect(() => validateVideoScript(script, inp)).not.toThrow();
  });

  it("keeps every field within the schema limits and the total within the time budget for long guide text", () => {
    const long = "이 제품은 바스켓과 트레이를 모두 분리해서 씻을 수 있고 손잡이가 단단해서 매일 쓰기에 부담이 적은 편이라 처음 쓰는 분도 편하게 다룰 수 있습니다.";
    const inp = input(6, { summary: `${long} ${long}`, title: "아주 긴 제목이 들어간 에어프라이어 구매 가이드 고르는 법과 추천 상품 비교 정리" });
    for (const p of inp.products) {
      p.bestFor = "작은 주방에서 혼자 또는 둘이 살면서 간단한 요리를 자주 해 먹는 분";
      p.pros = [long, long];
    }
    const script = assembleVideoScript(inp);
    expect([...script.hook].length).toBeLessThanOrEqual(40);
    for (const s of script.scenes) {
      expect([...s.narration].length).toBeLessThanOrEqual(120);
      expect([...s.caption].length).toBeLessThanOrEqual(24);
    }
    expect(estimateNarrationSec(script)).toBeLessThanOrEqual(VIDEO_SCRIPT_MAX_SEC);
    expect(() => validateVideoScript(script, inp)).not.toThrow();
  });

  it("works when the guide has no bestFor or pros for a product", () => {
    const inp = input(3);
    for (const p of inp.products) {
      p.bestFor = undefined;
      p.pros = undefined;
    }
    expect(() => validateVideoScript(assembleVideoScript(inp), inp)).not.toThrow();
  });
});
