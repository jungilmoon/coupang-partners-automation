import { describe, expect, it, vi } from "vitest";
import { buildUserMessage, DraftValidationError, FIXED_PROMPT_RULES, generateDraft } from "./generate-draft";
import type { LlmClient } from "./llm";
import { makeDraft, makeInput } from "./test-fixtures";

function fakeLlm(output: unknown, model = "fake-model") {
  const complete = vi.fn(async () => output);
  const llm: LlmClient = { model, complete };
  return { llm, complete };
}

const prompt = { body: "너는 구매 가이드 작성자다. 가격과 스펙 숫자는 새로 만들지 않는다.", version: 3 };

describe("buildUserMessage", () => {
  const input = makeInput({ notes: "소음 50dB 이하 제품 위주" });
  const msg = buildUserMessage(input);

  it("contains the topic title", () => {
    expect(msg).toContain("에어프라이어 고르는 법");
  });

  it("contains every product id, name and integer price", () => {
    for (const p of input.products) {
      expect(msg).toContain(String(p.productId));
      expect(msg).toContain(p.name);
      expect(msg).toContain(String(p.price));
    }
  });

  it("contains the price basis date", () => {
    expect(msg).toContain("2026-11-25");
  });
});

describe("generateDraft", () => {
  const input = makeInput();

  it("returns the validated draft with the model and prompt version", async () => {
    const draft = makeDraft();
    const { llm } = fakeLlm(draft);
    const result = await generateDraft({ llm, prompt, input });
    expect(result.draft).toEqual(draft);
    expect(result.model).toBe("fake-model");
    expect(result.promptVersion).toBe(3);
  });

  it("calls the LLM exactly once with the prompt as system and the built user message", async () => {
    const { llm, complete } = fakeLlm(makeDraft());
    await generateDraft({ llm, prompt, input });
    expect(complete).toHaveBeenCalledTimes(1);
    const req = (complete.mock.calls[0] as unknown as [{ system: string; user: string; schema: { safeParse: (v: unknown) => { success: boolean } } }])[0];
    // The editable prompt comes first; fixed DB-only rules are always appended so an edited
    // prompt version cannot drop them.
    expect(req.system.startsWith(prompt.body)).toBe(true);
    expect(req.system).toContain(FIXED_PROMPT_RULES);
    expect(FIXED_PROMPT_RULES).toContain("가격");
    expect(FIXED_PROMPT_RULES).toContain("입력에 없는 숫자");
    expect(req.user).toBe(buildUserMessage(input));
    // The structured-output schema it asks for must accept a valid guide draft.
    expect(req.schema.safeParse(makeDraft()).success).toBe(true);
  });

  it("rejects output that does not match the schema", async () => {
    const { llm } = fakeLlm({ title: "제목만 있음" });
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("rejects non-object output", async () => {
    const { llm } = fakeLlm("그냥 문자열");
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("rejects a productId that is not in the input", async () => {
    const { llm } = fakeLlm(makeDraft([101, 102, 999]));
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("rejects a draft that omits an input product", async () => {
    const { llm } = fakeLlm(makeDraft([101, 102]));
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("rejects a draft that lists the same product twice", async () => {
    const { llm } = fakeLlm(makeDraft([101, 102, 103, 101]));
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("rejects a product carrying a price key (LLM must not invent prices)", async () => {
    const draft = makeDraft();
    const output = { ...draft, products: draft.products.map((p) => ({ ...p, price: 29900 })) };
    const { llm } = fakeLlm(output);
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(DraftValidationError);
  });

  it("DraftValidationError is an Error", async () => {
    const { llm } = fakeLlm(makeDraft([101]));
    await expect(generateDraft({ llm, prompt, input })).rejects.toBeInstanceOf(Error);
  });
});
