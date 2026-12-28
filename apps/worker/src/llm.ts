// LLM for draft generation: real Claude, or a free mock when LLM_MOCK=true (local cycles, demos).
import { createAnthropicLlm, type LlmClient } from "@repo/content";

/**
 * Mock writer: builds a valid GuideDraft from the DB facts in the user message. Its prose has no
 * numbers, prices or forbidden words, so drafts pass the automatic checks without an API call.
 */
/** A short script with no digits: intro, one scene per product (up to 5), compare fillers, summary (5–7 scenes). */
function mockVideoScript(products: { productId: number; isRocket?: boolean }[]) {
  const fillers = [
    { kind: "compare", narration: "구성과 관리 방법을 나란히 놓고 비교해 보세요.", caption: "구성과 관리 비교" },
    { kind: "compare", narration: "배송과 교환 조건도 미리 살펴두면 좋아요.", caption: "배송과 교환 확인" },
    { kind: "compare", narration: "자주 쓰는 장소를 떠올리면 고르기 쉬워요.", caption: "쓰는 장소 떠올리기" },
  ];
  const scenes: { kind: string; productId?: number; narration: string; caption: string }[] = [
    { kind: "intro", narration: "살 때 헷갈리는 부분을 짧게 정리해 볼게요.", caption: "고르기 전에 확인할 것" },
    ...products.slice(0, 5).map((p) => ({
      kind: "product",
      productId: p.productId,
      narration: p.isRocket ? "로켓배송이라 받는 시점을 맞추기 쉬운 상품이에요." : "기본 구성에 충실한 상품이에요.",
      caption: p.isRocket ? "로켓배송" : "기본에 충실",
    })),
  ];
  while (scenes.length < 4) scenes.push(fillers[scenes.length - 1 - Math.min(products.length, 5)] ?? fillers[0]!);
  scenes.push({ kind: "summary", narration: "쓰임새를 먼저 정하고 상세 페이지에서 사양을 확인하세요.", caption: "쓰임새부터 정하기" });
  return { hook: "고르기 전에 이것부터 확인하세요", scenes };
}

/** An ad script: one line per step, no digits, the product said as given. */
function mockAdScript(product: { sayName: string; shortName: string }) {
  const moment = "She stands at the counter with both hands resting on it and smiles gently";
  return {
    story: "고르다 지친 사람이 하나를 골라 편해진다",
    hook: "고르기 전에 이것부터",
    scenes: {
      hook: { narration: "살림하다 보면 꼭 이런 순간 있죠?", caption: "꼭 이런 순간" },
      worse: { narration: "챙길 건 쌓이고, 손은 모자라고", caption: "챙길 건 쌓이고" },
      problem: { narration: "하던 대로 하자니 번거롭고", caption: "하던 대로는 번거롭고" },
      useStart: { narration: "이럴 땐 하나만 꺼내서", caption: "하나만 꺼내서" },
      use: { narration: "가볍게 쓰면 끝!", caption: "가볍게 쓰면 끝!" },
      reveal: { narration: `바로, ${product.sayName}!`, caption: product.shortName },
      feature: { narration: "기본 구성에 충실해요.", caption: "기본에 충실한 구성" },
    },
    person: "woman_30s",
    place: "kitchen",
    cover: "She looks at the camera with wide surprised eyes and raises one hand",
    frames: { shock: moment, worse: moment, oldWay: moment, pick: moment, use: moment, useMore: moment, done: moment },
    useLoop: true,
  };
}

export function createMockLlm(): LlmClient {
  return {
    model: "mock-llm",
    async complete({ user }) {
      const json = /```json\s*([\s\S]*?)\s*```/.exec(user)?.[1];
      if (!json) throw new Error("mock LLM: no facts JSON in the user message");
      const facts = JSON.parse(json) as {
        kind?: string;
        topic: { title: string; keyword: string };
        product: { sayName: string; shortName: string };
        products: { productId: number; triedByMe?: boolean; isRocket?: boolean }[];
      };
      if (facts.kind === "ad-script") return mockAdScript(facts.product);
      if (facts.kind === "video-script") return mockVideoScript(facts.products);
      const keyword = facts.topic.keyword.trim() || facts.topic.title.replace(/[0-9]/g, "").trim() || "생활용품";
      return {
        title: `${keyword} 살 때 먼저 따져 볼 것`,
        summary: "처음 장만하는 분이 쓰임새와 관리 방법을 기준으로 후보를 좁힐 수 있게 정리했습니다. 실제 판매 정보는 상세 페이지에서 꼭 확인하세요.",
        criteria: [
          { name: "쓰임새", description: "어디에서 얼마나 자주 쓸지 먼저 정하면 필요한 기능이 분명해집니다." },
          { name: "관리 방법", description: "세척과 보관이 번거로우면 손이 덜 가니 분리와 손질 방법을 살펴보세요." },
          { name: "배송과 교환", description: "받는 시점과 교환 조건을 미리 확인하면 실패 부담이 줄어듭니다." },
        ],
        products: facts.products.map((p) => ({
          productId: p.productId,
          pros: [p.isRocket ? "로켓배송 상품이라 받는 시점을 맞추기 쉽습니다." : "기본 구성에 충실한 편입니다."],
          cons: ["세부 사양은 상세 페이지에서 직접 확인해야 합니다."],
          bestFor: "기본에 충실한 제품을 찾는 분",
        })),
        comparison: {
          columns: ["확인할 점"],
          rows: facts.products.map((p) => ({ productId: p.productId, cells: ["상세 페이지 사양"] })),
        },
        faq: [{ q: "무엇부터 비교하면 좋을까요?", a: "쓰임새를 먼저 정하고, 관리 방법과 교환 조건을 차례로 살펴보세요." }],
      };
    },
  };
}

export function createWorkerLlm(env: Record<string, string | undefined>): LlmClient {
  if (env.LLM_MOCK === "true") return createMockLlm();
  return createAnthropicLlm({ model: env.ANTHROPIC_MODEL || undefined });
}
