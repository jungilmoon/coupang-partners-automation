import { describe, expect, it } from "vitest";
import { DISCLOSURE_TEXT, hasDisclosure } from "./disclosure";

describe("DISCLOSURE_TEXT", () => {
  it("is the exact FTC-guideline sentence required by Coupang Partners", () => {
    expect(DISCLOSURE_TEXT).toBe(
      "이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
    );
  });

  it("uses the definite wording (제공받습니다), not the vague one (받을 수 있음)", () => {
    expect(DISCLOSURE_TEXT).toContain("제공받습니다");
    expect(DISCLOSURE_TEXT).not.toContain("받을 수 있");
  });
});

describe("hasDisclosure", () => {
  it("passes when the body starts with the disclosure", () => {
    expect(hasDisclosure(`${DISCLOSURE_TEXT}\n\n본문`)).toBe(true);
  });

  it("ignores leading whitespace", () => {
    expect(hasDisclosure(`\n  ${DISCLOSURE_TEXT}\n본문`)).toBe(true);
  });

  it("fails when the disclosure is missing", () => {
    expect(hasDisclosure("본문만 있는 글")).toBe(false);
  });

  it("fails when the disclosure only appears at the bottom", () => {
    expect(hasDisclosure(`본문\n\n${DISCLOSURE_TEXT}`)).toBe(false);
  });
});
