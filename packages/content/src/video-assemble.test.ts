// Step 11 (free production): the video script is assembled from the published guide's own text,
// without an LLM call, and must read like someone talking (2026-12-18 operator request).
import { describe, expect, it } from "vitest";
import { MAX_ASSEMBLED_PRODUCTS, assembleVideoScript, sayableName, spokenProductNames, toHaeyo, withJosa } from "./video-assemble";
import {
  VIDEO_SCRIPT_MAX_SEC,
  VideoScriptError,
  estimateNarrationSec,
  validateVideoScript,
  type VideoScript,
  type VideoScriptInput,
} from "./videos";

/** The production guide behind video 9TJ (2026-12-17), as loadVideoScriptInput returns it. */
const GLOVES: VideoScriptInput = {
  post: {
    id: 24,
    title: "손이 편한 위생장갑 고르는 법과 상품 5종 비교",
    summary:
      "주방, 조리, 청소 때 쓸 일회용 위생장갑을 찾는 분을 위한 가이드입니다. 두께감, 포장 방식, 수량, 배송 방식을 기준으로 다섯 가지 상품을 비교했습니다. 가격은 화면에 따로 표시되니 용도에 맞는 상품인지 먼저 확인해 보세요.",
    criteria: [
      { name: "두께와 질감", description: "조리할 때 찢어지지 않을 정도로 두께가 있는지 보세요." },
      { name: "포장 방식", description: "케이스형은 한 장씩 뽑기 편하고, 박스형은 보관이 쉽습니다." },
      { name: "수량과 사용 빈도", description: "매일 쓰면 대용량이 낫고, 가끔 쓰면 적은 수량이 부담이 적습니다." },
      { name: "용도 적합성", description: "식재료를 만질 계획이라면 상세 페이지에서 용도를 꼭 확인하세요." },
      { name: "배송 방식", description: "급하게 필요하면 로켓배송 여부가 중요합니다." },
    ],
  },
  products: [
    {
      productId: 1,
      name: "코멧 손이 편한 위생장갑",
      isRocket: true,
      bestFor: "착용감을 우선하면서 로켓배송으로 받고 싶은 분께 맞습니다.",
      pros: ["상품명에 손이 편한 점을 내세운 제품이라 착용감을 중시하는 분이 보기 좋습니다.", "로켓배송 상품이라 빠른 수령을 기대할 수 있습니다."],
    },
    {
      productId: 2,
      name: "브릭글로 엠보싱 비닐 위생장갑 도톰형, 500개입, 1개",
      isRocket: true,
      bestFor: "튼튼한 느낌과 손에 잡는 감을 중시하는 분께 맞습니다.",
      pros: ["도톰형이라 가벼운 작업에서 찢어짐이 걱정되는 분께 어울립니다.", "엠보싱 표면이라 미끄러운 식재료를 다룰 때 도움이 될 수 있습니다.", "로켓배송 상품입니다."],
    },
    {
      productId: 3,
      name: "EZn이지엔 위생장갑 플러스, 500개입, 1개",
      isRocket: true,
      bestFor: "대용량을 쟁여 두고 꾸준히 쓰는 분께 맞습니다.",
      pros: ["플러스라는 이름의 상위 구성으로, 라이트와 차이를 비교해 고를 수 있습니다.", "대용량이라 자주 쓰는 집이나 가게에서 자주 사러 갈 필요가 줄어듭니다.", "로켓배송 상품입니다."],
    },
    {
      productId: 4,
      name: "EZn이지엔 위생 장갑 라이트, 500개입, 1개",
      isRocket: true,
      bestFor: "간단한 조리나 정리용으로 넉넉히 쓰고 싶은 분께 맞습니다.",
      pros: ["라이트 구성이라 가벼운 작업에 부담 없이 쓰기 좋을 수 있습니다.", "대용량이라 여유 있게 쓸 수 있습니다.", "로켓배송 상품입니다."],
    },
    {
      productId: 5,
      name: "레디홈 위생장갑 플라스틱 케이스형 일회용 비닐장갑 주방용 업소용, 3개, 200개입",
      isRocket: false,
      bestFor: "여러 곳에 두고 빠르게 뽑아 쓰고 싶은 분께 맞습니다.",
      pros: ["케이스형이라 한 장씩 꺼내 쓰기 편하고 주방에 두기 좋습니다.", "케이스가 여러 개 들어 있어 주방과 다른 공간에 나눠 둘 수 있습니다."],
    },
  ],
  references: [],
};

function input(productCount: number, over: Partial<VideoScriptInput["post"]> = {}): VideoScriptInput {
  return {
    post: {
      id: 1,
      title: "에어프라이어 고르는 법과 추천 5선",
      summary: "처음 장만하는 분이 쓰임새와 관리 방법을 기준으로 후보를 좁힐 수 있게 정리했습니다.",
      criteria: [
        { name: "용량", description: "식구 수에 맞는 크기를 고르세요." },
        { name: "세척", description: "바스켓 분리가 쉬우면 관리가 편합니다." },
        { name: "소음", description: "밤에 쓴다면 작동 소리를 확인하세요." },
      ],
      ...over,
    },
    products: Array.from({ length: productCount }, (_, i) => ({
      productId: 100 + i,
      name: `테스트${String.fromCharCode(65 + i)} 에어프라이어 5L`,
      isRocket: i % 2 === 0,
      bestFor: "혼자 사는 분께 맞습니다.",
      pros: ["바스켓을 통째로 씻을 수 있습니다.", "조작부가 단순합니다."],
    })),
    references: [],
  };
}

const narrations = (s: VideoScript) => s.scenes.map((x) => x.narration);

describe("withJosa", () => {
  it.each([
    ["코멧 위생장갑", "은/는", "코멧 위생장갑은"],
    ["EZn이지엔 플러스", "은/는", "EZn이지엔 플러스는"],
    ["레디홈 위생장갑", "이/가", "레디홈 위생장갑이"],
    ["브릭글로 도톰형", "을/를", "브릭글로 도톰형을"],
    ["세타필 크림", "을/를", "세타필 크림을"],
    ["펜몽 습자지", "이라면/라면", "펜몽 습자지라면"],
    ["사는 분", "이라면/라면", "사는 분이라면"],
    ["두께와 질감", "이랑/랑", "두께와 질감이랑"],
    ["포장 방식", "이랑/랑", "포장 방식이랑"],
  ] as const)("%s + %s → %s", (word, josa, expected) => {
    expect(withJosa(word, josa)).toBe(expected);
  });
});

describe("toHaeyo", () => {
  it.each([
    ["케이스형이라 한 장씩 꺼내 쓰기 편하고 주방에 두기 좋습니다.", "케이스형이라 한 장씩 꺼내 쓰기 편하고 주방에 두기 좋아요."],
    ["도톰형이라 가벼운 작업에서 찢어짐이 걱정되는 분께 어울립니다.", "도톰형이라 가벼운 작업에서 찢어짐이 걱정되는 분께 어울려요."],
    ["엠보싱 표면이라 미끄러운 식재료를 다룰 때 도움이 될 수 있습니다.", "엠보싱 표면이라 미끄러운 식재료를 다룰 때 도움이 될 수 있어요."],
    ["대용량이라 자주 사러 갈 필요가 줄어듭니다.", "대용량이라 자주 사러 갈 필요가 줄어요."],
    ["바스켓 분리가 쉬우면 관리가 편합니다.", "바스켓 분리가 쉬우면 관리가 편해요."],
    ["처음 써 보기에 부담이 적은 용량입니다.", "처음 써 보기에 부담이 적은 용량이에요."],
    ["소형 모델입니다", "소형 모델이에요."],
    ["올스텐 구성의 미니 가습기입니다.", "올스텐 구성의 미니 가습기예요."],
    ["처음 시도할 때 부담이 적습니다", "처음 시도할 때 부담이 적어요."],
    ["이미 해요체예요.", "이미 해요체예요."],
  ])("%s", (from, to) => {
    expect(toHaeyo(from)).toBe(to);
  });

  it("returns null when it cannot turn the ending into spoken style", () => {
    expect(toHaeyo("이 제품은 엄청 빠르게 가열됩니까?")).toBeNull();
    expect(toHaeyo("특별한 문체로 끝난다")).toBeNull();
  });
});

describe("spokenProductNames", () => {
  it("shortens long Coupang names to brand + a telling word, without commas, and keeps same-brand products apart", () => {
    const names = spokenProductNames(GLOVES.products.map((p) => p.name), GLOVES.post.title);
    expect(names).toEqual(["코멧 위생장갑", "브릭글로 도톰형", "EZn이지엔 플러스", "EZn이지엔 라이트", "레디홈 케이스형"]);
  });

  it("drops size units and names same-brand products by what sets them apart (세타필 ×3)", () => {
    const names = spokenProductNames(
      [
        "세타필 모이스춰라이징 로션, 1.25L, 1개",
        "세타필 모이스춰라이징 로션 591ml + 여행용 로션 29ml X 2, 591ml, 1세트",
        "세타필 모이스춰라이징 크림, 550g, 1개",
        "블랑카우 보습지속 모이스처 리페어 바디로션, 2개, 500ml",
      ],
      "세타필 모이스춰라이징 로션 고르는 법과 상품 비교",
    );
    expect(names).toEqual(["세타필 로션", "세타필 여행용", "세타필 크림", "블랑카우 바디로션"]);
    for (const n of names) expect(n).not.toMatch(/\b(ml|L|g|X)\b/);
  });

  it("drops store prefixes and digits and never repeats a name", () => {
    const names = spokenProductNames(
      [
        "[백화점 입점] 풀라스 UV 살균 대용량 무선 미니 가습기 무소음 책상",
        "백화점 입점 풀라스 복합식 가습기 7L 대용량 100도 가열 살균 무소음",
        "MIFAN 3구 분무 초음파 가습기 3.5L 무소음 무드등 탁상용 가정용",
      ],
      "가습기 고르는 법: 복합식·초음파·미니 5종 비교",
    );
    expect(names[2]).toBe("MIFAN 가습기");
    expect(names[0]).toMatch(/^풀라스 /);
    expect(names[1]).toMatch(/^풀라스 /);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).not.toMatch(/[\d,[\]()]/);
  });
});

describe("assembleVideoScript", () => {
  it("turns the real 9TJ guide into a spoken script that passes validateVideoScript", () => {
    const script = assembleVideoScript(GLOVES);
    expect(() => validateVideoScript(script, GLOVES)).not.toThrow();
    expect(estimateNarrationSec(script)).toBeLessThanOrEqual(VIDEO_SCRIPT_MAX_SEC);
    expect(script.scenes.filter((s) => s.kind === "product").map((s) => s.productId)).toEqual([1, 2, 3, 4, 5]);
  });

  it("speaks in 해요체: no written endings, no broken '맞습니다에게', no meta sentences", () => {
    const text = narrations(assembleVideoScript(GLOVES)).join(" ");
    expect(text).not.toMatch(/습니다|입니다|합니다|됩니다/);
    expect(text).not.toContain("맞습니다");
    expect(text).not.toMatch(/가이드|상품명|라는 이름|로켓배송 상품|번째 상품/);
  });

  it("opens by talking to the viewer and does not repeat one sentence frame for every product", () => {
    const script = assembleVideoScript(GLOVES);
    expect(script.scenes[0]!.narration).toMatch(/\?/);
    const products = script.scenes.filter((s) => s.kind === "product").map((s) => s.narration);
    expect(products[0]).toMatch(/^먼저 /);
    expect(products[products.length - 1]).toMatch(/^마지막으로 /);
    // Different sentence frames: endings and openings vary across product scenes.
    expect(new Set(products.map((n) => n.slice(-5))).size).toBeGreaterThanOrEqual(3);
    expect(new Set(products.map((n) => n.split(" ")[0])).size).toBeGreaterThanOrEqual(3);
  });

  it("names products by their short spoken names and captions them without trailing punctuation", () => {
    const script = assembleVideoScript(GLOVES);
    const products = script.scenes.filter((s) => s.kind === "product");
    expect(products.map((s) => s.caption)).toEqual(["코멧 위생장갑", "브릭글로 도톰형", "EZn이지엔 플러스", "EZn이지엔 라이트", "레디홈 케이스형"]);
    products.forEach((s) => expect(s.narration).toContain(sayableName(s.caption)));
    // The Latin brand is not read before its Hangul reading (TTS said "이지엔 이지엔", QA 2026-12-18).
    expect(products[2]!.narration).toContain("이지엔 플러스");
    expect(products[2]!.narration).not.toContain("EZn");
  });

  it("says a Latin brand with a Hangul reading only once", () => {
    expect(sayableName("EZn이지엔 플러스")).toBe("이지엔 플러스");
    expect(sayableName("LG엘지 퓨리케어")).toBe("엘지 퓨리케어");
    // Not a reading of the letters: keep both ("LG전자" is said "엘지전자").
    expect(sayableName("LG전자 퓨리케어")).toBe("LG전자 퓨리케어");
    expect(sayableName("BRICKGLO 도톰형")).toBe("BRICKGLO 도톰형");
    expect(sayableName("코멧 위생장갑")).toBe("코멧 위생장갑");
  });

  it("uses the guide's bestFor (without its ending) and spoken pros", () => {
    const text = narrations(assembleVideoScript(GLOVES)).join(" ");
    expect(text).toMatch(/대용량을 쟁여 두고 꾸준히 쓰는 분/);
    expect(text).toMatch(/좋아요|어울려요|있어요|줄어요/);
  });

  it("closes with two or three criteria", () => {
    const last = assembleVideoScript(GLOVES).scenes.at(-1)!;
    expect(last.kind).toBe("summary");
    expect(last.narration).toContain("두께와 질감");
    expect(last.narration).toContain("포장 방식");
  });

  it("fills up to five scenes with the guide's criteria when there are few products", () => {
    const inp = input(1);
    const script = assembleVideoScript(inp);
    expect(script.scenes.length).toBeGreaterThanOrEqual(5);
    expect(script.scenes.filter((s) => s.kind === "compare").length).toBeGreaterThan(0);
    expect(() => validateVideoScript(script, inp)).not.toThrow();
    expect(narrations(script).join(" ")).not.toMatch(/습니다|입니다|합니다/);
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

  it("does not read size formulas like '10종 x 10p' aloud (TTS says 엑스)", () => {
    const inp = input(1); // one product: no length pressure, so the pro sentence is used
    inp.products[0]!.pros = ["10종 x 10p 구성이라 색과 장수를 넉넉히 쓸 수 있습니다.", "바스켓을 통째로 씻을 수 있습니다."];
    inp.products[0]!.name = "테스트A 에어프라이어 10종 x 10p";
    const text = narrations(assembleVideoScript(inp)).join(" ");
    expect(text).not.toMatch(/\d\S*\s*[xX×]\s*\d/);
    expect(text).toContain("바스켓을 통째로 씻을 수 있어요.");
  });

  it("skips guide sentences with numbers that are not in the title or product names", () => {
    const inp = input(3);
    inp.products[0]!.pros = ["하루 12시간 켜 두어도 괜찮습니다.", "바스켓을 통째로 씻을 수 있습니다."];
    const script = assembleVideoScript(inp);
    const text = [script.hook, ...script.scenes.flatMap((s) => [s.narration, s.caption])].join(" ");
    expect(text).not.toContain("12");
    expect(() => validateVideoScript(script, inp)).not.toThrow();
  });

  it("keeps every field within the schema limits and the total within the time budget for long guide text", () => {
    const long = "이 제품은 바스켓과 트레이를 모두 분리해서 씻을 수 있고 손잡이가 단단해서 매일 쓰기에 부담이 적은 편이라 처음 쓰는 분도 편하게 다룰 수 있습니다.";
    const inp = input(6, { title: "아주 긴 제목이 들어간 에어프라이어 구매 가이드 고르는 법과 추천 상품 비교 정리" });
    for (const p of inp.products) {
      p.bestFor = "작은 주방에서 혼자 또는 둘이 살면서 간단한 요리를 자주 해 먹는 분께 맞습니다.";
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
