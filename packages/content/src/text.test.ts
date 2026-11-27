import { describe, expect, it } from "vitest";
import { collectText, similarity } from "./text";

describe("collectText", () => {
  it("joins every string leaf of nested objects and arrays with newlines, in order", () => {
    const value = { a: "하나", b: ["둘", { c: "셋", d: ["넷"] }], e: "다섯" };
    expect(collectText(value)).toBe("하나\n둘\n셋\n넷\n다섯");
  });

  it("ignores numbers, booleans and null", () => {
    const value = { productId: 101, ok: true, nothing: null, name: "이름", list: [1, "값", false] };
    expect(collectText(value)).toBe("이름\n값");
  });

  it("returns a top-level string as is", () => {
    expect(collectText("그대로")).toBe("그대로");
  });

  it("returns an empty string when there are no strings", () => {
    expect(collectText(42)).toBe("");
    expect(collectText({ a: 1, b: [true] })).toBe("");
    expect(collectText(null)).toBe("");
  });
});

describe("similarity", () => {
  it("is 1 for identical text", () => {
    expect(similarity("에어프라이어 고르는 법", "에어프라이어 고르는 법")).toBe(1);
  });

  it("is 0 for text with no common 3-grams", () => {
    expect(similarity("가나다라마", "바사아자차")).toBe(0);
  });

  it("is symmetric", () => {
    const a = "에어프라이어는 바스켓 크기가 중요합니다";
    const b = "전기포트는 용량과 소음이 중요합니다";
    expect(similarity(a, b)).toBe(similarity(b, a));
  });

  it("is strictly between 0 and 1 for partially overlapping text", () => {
    const s = similarity("에어프라이어 바스켓 크기", "에어프라이어 세척 방법");
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(1);
  });

  it("collapses whitespace before comparing", () => {
    expect(similarity("에어프라이어   고르는\n\n법", "에어프라이어 고르는 법")).toBe(1);
  });

  it("matches the 3-gram Jaccard value", () => {
    // "abcd" -> {abc, bcd}; "bcde" -> {bcd, cde}; intersection 1, union 3.
    expect(similarity("abcd", "bcde")).toBeCloseTo(1 / 3, 10);
  });
});
