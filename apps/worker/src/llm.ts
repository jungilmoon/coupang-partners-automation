// LLM for draft generation: real Claude, or a free mock when LLM_MOCK=true (local cycles, demos).
import { createAnthropicLlm, type LlmClient } from "@repo/content";

/**
 * Mock writer: builds a valid GuideDraft from the DB facts in the user message. Its prose has no
 * numbers, prices or forbidden words, so drafts pass the automatic checks without an API call.
 */
export function createMockLlm(): LlmClient {
  return {
    model: "mock-llm",
    async complete({ user }) {
      const json = /```json\s*([\s\S]*?)\s*```/.exec(user)?.[1];
      if (!json) throw new Error("mock LLM: no facts JSON in the user message");
      const facts = JSON.parse(json) as {
        topic: { title: string; keyword: string };
        products: { productId: number; triedByMe?: boolean; isRocket?: boolean }[];
      };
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
