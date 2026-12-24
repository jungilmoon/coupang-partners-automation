import { describe, expect, it } from "vitest";
import { collectText } from "./text";
import { draftFields, searchDraft } from "./draft-search";
import { makeDraft } from "./test-fixtures";

describe("searchDraft", () => {
  it("says where the phrase is, with the text around it", () => {
    const draft = makeDraft();
    draft.faq[0]!.q = "겹이 많을수록 무조건 따뜻한가요?";
    expect(searchDraft(draft, "", "무조건")).toEqual([
      { key: "faq.0.q", label: "자주 묻는 질문 1 질문", start: 8, end: 11, before: "겹이 많을수록 ", match: "무조건", after: " 따뜻한가요?" },
    ]);
  });

  it("ignores spaces and case, and treats special characters literally", () => {
    const draft = makeDraft();
    draft.summary = "최저가  보장 (USB-C)";
    expect(searchDraft(draft, "", "최저가 보장")[0]?.match).toBe("최저가  보장");
    expect(searchDraft(draft, "", "(usb")[0]?.match).toBe("(USB");
    expect(searchDraft(draft, "", ".*")).toEqual([]);
  });

  it("offsets of pros point into the one-per-line textarea value; notes are searched too", () => {
    const draft = makeDraft();
    draft.products[1]!.pros = ["가벼움", "조용함"];
    expect(searchDraft(draft, "", "조용")[0]).toMatchObject({ key: "products.1.pros", start: 4, end: 6 });
    expect(searchDraft(draft, "직접 써 봄", "직접")[0]?.key).toBe("notes");
  });

  it("finds nothing for a blank query", () => {
    expect(searchDraft(makeDraft(), "", "  ")).toEqual([]);
  });

  it("covers every text of the draft", () => {
    const draft = makeDraft();
    expect(draftFields(draft).map((f) => f.text).join("\n").split("\n").filter(Boolean).sort()).toEqual(collectText(draft).split("\n").sort());
  });
});
