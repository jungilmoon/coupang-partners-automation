import {
  checkForbiddenWords,
  checkNumbers,
  collectText,
  generateDraft,
  validateDraft,
  type DraftInput,
} from "@repo/content";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkerLlm } from "./llm";

// Shaped like the inputs the jobs build: seed/fixture product names with digits in them.
const INPUT: DraftInput = {
  topic: { id: 4, title: "제습기 고르는 법", keyword: "제습기", categoryId: 5 },
  products: [
    { productId: 25, name: "무선 청소기", price: 107000, isRocket: true, triedByMe: true, linkId: 25 },
    { productId: 26, name: "제습기 10L", price: 124900, isRocket: false, triedByMe: false, linkId: 26 },
    { productId: 27, name: "가습기 4L", price: 141800, isRocket: true, triedByMe: false, linkId: 27 },
    { productId: 28, name: "원터치 텐트 4인용", price: 89000, isRocket: true, triedByMe: false, linkId: null },
    { productId: 29, name: "멀티탭 6구", price: 49900, isRocket: false, triedByMe: false, linkId: 29 },
  ],
  priceBasisDate: "2026-11-27",
};

const PROMPT = { body: "테스트 프롬프트", version: 1 };

describe("createWorkerLlm", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("LLM_MOCK=true", () => {
    const llm = createWorkerLlm({ LLM_MOCK: "true" });

    it("returns a mock client named mock-llm", () => {
      expect(llm.model).toBe("mock-llm");
    });

    it("never touches the network", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await generateDraft({ llm, prompt: PROMPT, input: INPUT });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("produces a draft that covers every product exactly once", async () => {
      const { draft, model } = await generateDraft({ llm, prompt: PROMPT, input: INPUT });
      expect(model).toBe("mock-llm");
      expect(() => validateDraft(draft, INPUT)).not.toThrow();
      expect(draft.products.map((p) => p.productId)).toEqual(INPUT.products.map((p) => p.productId));
    });

    it("passes the numbers and forbidden-word checks (no invented numbers, no prices)", async () => {
      const { draft } = await generateDraft({ llm, prompt: PROMPT, input: INPUT });
      expect(checkNumbers(draft, INPUT).issues).toEqual([]);
      expect(checkForbiddenWords(collectText(draft)).issues).toEqual([]);
      // No money amounts at all: prices come from the DB at render time.
      expect(collectText(draft)).not.toMatch(/\d\s*원/);
    });

    it("works for a single product and for a post without a topic keyword", async () => {
      const single: DraftInput = { ...INPUT, topic: { id: null, title: "글 제목", keyword: "", categoryId: null }, products: INPUT.products.slice(0, 1) };
      const { draft } = await generateDraft({ llm, prompt: PROMPT, input: single });
      expect(draft.products).toHaveLength(1);
      expect(checkNumbers(draft, single).issues).toEqual([]);
    });
  });

  describe("real LLM", () => {
    it("returns the Anthropic client with the default Sonnet 5.5 model when LLM_MOCK is not 'true'", () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const llm = createWorkerLlm({ ANTHROPIC_API_KEY: "test-key" });
      expect(llm.model).toBe("claude-sonnet-5-5");
      expect(llm.model).not.toBe("mock-llm");
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("treats any value other than exactly 'true' as real", () => {
      expect(createWorkerLlm({ LLM_MOCK: "false", ANTHROPIC_API_KEY: "test-key" }).model).toBe("claude-sonnet-5-5");
      expect(createWorkerLlm({ LLM_MOCK: "TRUE ", ANTHROPIC_API_KEY: "test-key" }).model).not.toBe("mock-llm");
    });
  });
});
