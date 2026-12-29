import { describe, expect, it } from "vitest";
import { coverTitle, fitFont, revealLead, splitAdText, splitNumbers, textEm } from "./ad-text";

describe("ad text", () => {
  it.each([
    ["요리하다 국물을 확 쏟았다면?", "요리하다 국물을", "확 쏟았다면?"],
    ["행주는 매번 빨아 쓰기 번거롭고", "행주는 매번", "빨아 쓰기 번거롭고"],
    ["그럴 땐, 모나리자 다용도", "그럴 땐,", "모나리자 다용도"],
    ["한 장 톡!", "", "한 장 톡!"],
    ["이럴 땐 한 장 톡 뜯어서", "이럴 땐", "한 장 톡 뜯어서"],
  ])("splits %s", (text, small, big) => expect(splitAdText(text)).toEqual({ small, big }));
  it.each([
    ["기름 튄 주방, 이럴 땐?", ["기름 튄 주방,", "이럴 땐?"]],
    ["국물 쏟았을 때?", ["국물 쏟았을 때?"]],
    ["창틈 찬바람, 이대로 두실 건가요?", ["창틈 찬바람,", "이대로 두실", "건가요?"]],
  ])("breaks the thumbnail title %s where the meaning breaks", (text, lines) => expect(coverTitle(text, 924, 118).lines).toEqual(lines));
  it("draws a title that is too long smaller, in at most three lines", () => {
    const t = coverTitle("가나다라마바사아자차카 타파하가나다라마바사", 924, 118);
    expect(t.lines.length).toBeLessThanOrEqual(3);
    for (const l of t.lines) expect(textEm(l) * t.font).toBeLessThanOrEqual(924);
  });
  it("every line fits the width", () => {
    for (const t of ["가나다라마바사아자차카타파하가나다라", "250매 × 12롤"]) expect(textEm(t) * fitFont(t, 940, 170)).toBeLessThanOrEqual(940);
  });
  it("sets numbers apart from units", () =>
    expect(splitNumbers("250매 × 12롤").filter((t) => t.number).map((t) => t.text)).toEqual(["250", "12"]));
  it("shows the words before the name in the reveal", () => {
    expect(revealLead("이럴 땐, 모나리자 다용도!", "모나리자 다용도")).toBe("이럴 땐,");
    expect(revealLead("모나리자 다용도!", "모나리자 다용도")).toBe("바로,");
    expect(revealLead("지금까지 이렇게 쓱쓱 닦아 준 건 바로 모나리자 다용도!", "모나리자 다용도")).toBe("바로,");
  });
});
