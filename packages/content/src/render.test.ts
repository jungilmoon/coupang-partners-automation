import { describe, expect, it } from "vitest";
import { DISCLOSURE_TEXT, hasDisclosure } from "./disclosure";
import { renderDraftText } from "./render";
import { makeDraft, makeInput } from "./test-fixtures";

describe("renderDraftText", () => {
  const input = makeInput();
  const draft = makeDraft();
  const text = renderDraftText(draft, input);

  it("starts with the fixed disclosure text", () => {
    expect(text.startsWith(DISCLOSURE_TEXT)).toBe(true);
    expect(hasDisclosure(text)).toBe(true);
  });

  it("keeps the disclosure first even if the draft tries to open with other text", () => {
    const tricky = { ...draft, summary: "광고 아님. 순수 후기입니다." };
    expect(renderDraftText(tricky, input).startsWith(DISCLOSURE_TEXT)).toBe(true);
  });

  it("does not include the title (the body starts under the title)", () => {
    expect(text).not.toContain(draft.title);
  });

  it("shows each product's DB name", () => {
    for (const p of input.products) expect(text).toContain(p.name);
  });

  it("shows each DB price formatted in won next to the price basis date", () => {
    expect(text).toMatch(/39,900원\s*\(2026-11-25 기준, 변동될 수 있음\)/);
    expect(text).toMatch(/31,900원\s*\(2026-11-25 기준, 변동될 수 있음\)/);
    expect(text).toMatch(/48,800원\s*\(2026-11-25 기준, 변동될 수 있음\)/);
  });

  it("uses input.priceBasisDate for the basis date", () => {
    const other = renderDraftText(draft, makeInput({ priceBasisDate: "2026-12-01" }));
    expect(other).toContain("(2026-12-01 기준, 변동될 수 있음)");
    expect(other).not.toContain("2026-11-25");
  });

  it("includes summary, criteria, pros, cons, best-for and faq text", () => {
    expect(text).toContain(draft.summary);
    for (const c of draft.criteria) {
      expect(text).toContain(c.name);
      expect(text).toContain(c.description);
    }
    for (const p of draft.products) {
      for (const s of p.pros) expect(text).toContain(s);
      for (const s of p.cons) expect(text).toContain(s);
      expect(text).toContain(p.bestFor);
    }
    for (const f of draft.faq) {
      expect(text).toContain(f.q);
      expect(text).toContain(f.a);
    }
  });

  it("follows the draft's product order", () => {
    const reversed = renderDraftText(makeDraft([103, 102, 101]), input);
    expect(reversed.indexOf("무선 핸드블렌더")).toBeLessThan(reversed.indexOf("에어프라이어 5L"));
  });
});
