import { describe, expect, it } from "vitest";
import { checkForbiddenWords } from "./checks";
import { fixForbiddenWords, replaceForbiddenWords } from "./forbidden-fix";
import { makeDraft } from "./test-fixtures";

describe("replaceForbiddenWords", () => {
  it.each([
    ["겹이 많을수록 무조건 따뜻한가요?", "겹이 많을수록 항상 따뜻한가요?"],
    ["비싼 제품이 무조건 좋은 것은 아닙니다.", "비싼 제품이 항상 좋은 것은 아닙니다."],
    ["무조건 큰 용량을 고르기보다 사용량을 보세요.", "무작정 큰 용량을 고르기보다 사용량을 보세요."],
    ["무조건 폭을 먼저 확인하세요.", "되도록 폭을 먼저 확인하세요."],
    ["비싸다고 무조건 좋다고 할 수는 없습니다.", "비싸다고 항상 좋다고 할 수는 없습니다."],
  ])("%s → %s", (from, to) => {
    const r = replaceForbiddenWords(from);
    expect(r.text).toBe(to);
    expect(r.replaced).toEqual([expect.objectContaining({ from: "무조건", sentence: to })]);
    expect(checkForbiddenWords(r.text).passed).toBe(true);
  });

  it("judges each sentence on its own", () => {
    expect(replaceForbiddenWords("무조건 따뜻한가요? 무조건 좋습니다.").text).toBe("항상 따뜻한가요? 무조건 좋습니다.");
  });

  it.each([
    "겨울에는 무조건 따뜻합니다.",
    "무조건 최저가입니다.",
    "무조건 최저가인가요?",
    "무조건 효과가 있습니다.",
    "무조건 통증이 낫습니다.",
    "이 제품이 무조건 1위입니다.",
    "무조건 문제없습니다.",
    "무조건 고장 나지 않습니다.",
    "무조건 타사 제품보다 좋습니다.",
    "무조건 사세요.",
    "무조건 사야 합니다.",
    "무조건 좋지 않나요?",
  ])("keeps the claim blocked: %s", (t) => {
    expect(replaceForbiddenWords(t)).toEqual({ text: t, replaced: [] });
  });

  it("leaves price, effect and health claims (and attached forms) blocked for a person", () => {
    for (const t of ["최저가 보장 상품입니다.", "부작용 없는 제품", "치료 효과가 있습니다.", "무조건적인 추천"]) {
      expect(replaceForbiddenWords(t)).toEqual({ text: t, replaced: [] });
      expect(checkForbiddenWords(t).passed).toBe(false);
    }
  });
});

describe("fixForbiddenWords", () => {
  it("fixes every text field and keeps the rest", () => {
    const draft = makeDraft();
    draft.faq[0]!.q = "무조건 따뜻한가요?";
    draft.products[0]!.pros = ["무조건 큰 것이 좋은 것은 아닙니다."];
    const r = fixForbiddenWords(draft);
    expect(r.draft.faq[0]!.q).toBe("항상 따뜻한가요?");
    expect(r.draft.products[0]!.pros).toEqual(["항상 큰 것이 좋은 것은 아닙니다."]);
    expect(r.draft.products[0]!.productId).toBe(draft.products[0]!.productId);
    expect(r.replaced).toHaveLength(2);
  });

  it("returns the same draft when there is nothing to replace", () => {
    const draft = makeDraft();
    expect(fixForbiddenWords(draft)).toEqual({ draft, replaced: [] });
    expect(fixForbiddenWords(draft).draft).toBe(draft);
  });
});
