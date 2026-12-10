// Step 9-4: Coupang best-category id table and short topic keywords from best-seller names.
import { describe, expect, it } from "vitest";
import { COUPANG_BEST_CATEGORIES, isCoupangBestCategoryId, shortenProductKeyword } from "./coupang-categories";

const EXPECTED = [
  { id: 1001, name: "여성패션" },
  { id: 1002, name: "남성패션" },
  { id: 1010, name: "뷰티" },
  { id: 1011, name: "출산/유아동" },
  { id: 1012, name: "식품" },
  { id: 1013, name: "주방용품" },
  { id: 1014, name: "생활용품" },
  { id: 1015, name: "홈인테리어" },
  { id: 1016, name: "가전디지털" },
  { id: 1017, name: "스포츠/레저" },
  { id: 1018, name: "자동차용품" },
  { id: 1019, name: "도서/음반/DVD" },
  { id: 1020, name: "완구/취미" },
  { id: 1021, name: "문구/오피스" },
  { id: 1024, name: "헬스/건강식품" },
  { id: 1025, name: "국내여행" },
  { id: 1026, name: "해외여행" },
  { id: 1029, name: "반려동물용품" },
  { id: 1030, name: "유아동패션" },
];

describe("COUPANG_BEST_CATEGORIES", () => {
  it("lists exactly the 19 public best-category ids with names, in order", () => {
    expect(COUPANG_BEST_CATEGORIES).toEqual(EXPECTED);
  });

  it("has unique ids", () => {
    const ids = COUPANG_BEST_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("contains the ids the seed uses (kitchen, baby, digital, camping, living)", () => {
    const ids = COUPANG_BEST_CATEGORIES.map((c) => c.id);
    for (const id of [1013, 1011, 1016, 1017, 1014]) expect(ids).toContain(id);
  });
});

describe("isCoupangBestCategoryId", () => {
  it.each(EXPECTED.map((c) => c.id))("accepts %i as a number and as a numeric string", (id) => {
    expect(isCoupangBestCategoryId(id)).toBe(true);
    expect(isCoupangBestCategoryId(String(id))).toBe(true);
  });

  it.each([
    ["1003 (gap in the table)", 1003],
    ["1022", 1022],
    ["0", 0],
    ["-1", -1],
    ["1013.5", 1013.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["empty string", ""],
    ["abc", "abc"],
    ["1013abc", "1013abc"],
    ["1003 as string", "1003"],
    ["null", null],
    ["undefined", undefined],
    ["object", { id: 1013 }],
    ["array", [1013]],
    ["boolean", true],
  ])("rejects %s", (_label, value) => {
    expect(isCoupangBestCategoryId(value)).toBe(false);
  });
});

describe("shortenProductKeyword", () => {
  it("drops promo words and tokens with digits, keeping the first 4 tokens", () => {
    expect(shortenProductKeyword("신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 대용량 4.5L 저소음")).toBe(
      "델리팬 글라스팟 유리 에어프라이어",
    );
  });

  it("drops bracketed parts", () => {
    expect(shortenProductKeyword("[정품] 필립스 에어프라이어 XXL (블랙)")).toBe("필립스 에어프라이어 XXL");
  });

  it("drops 【】 and <> brackets too", () => {
    expect(shortenProductKeyword("【쿠팡특가】 무선 청소기 <한정판> 화이트")).toBe("무선 청소기 화이트");
  });

  it("drops a size token in the middle and keeps Latin brand words", () => {
    expect(shortenProductKeyword("OYEAH 저소음 에어프라이어 5.0L 시각화 대용량")).toBe("OYEAH 저소음 에어프라이어 시각화");
  });

  it("drops tokens with digits such as 12시간 and 20000mAh", () => {
    expect(shortenProductKeyword("12시간 보온 텀블러")).toBe("보온 텀블러");
    expect(shortenProductKeyword("보조배터리 20000mAh")).toBe("보조배터리");
  });

  it("drops promo words 신제품, 정품, 특가, 무료배송, 당일발송, 1+1", () => {
    expect(shortenProductKeyword("특가 무료배송 당일발송 정품 신제품 1+1 캠핑 의자")).toBe("캠핑 의자");
  });

  it("collapses whitespace and trims", () => {
    expect(shortenProductKeyword("  무선   이어폰\t 화이트  ")).toBe("무선 이어폰 화이트");
  });

  it("keeps a short clean name as is", () => {
    expect(shortenProductKeyword("무선 핸드블렌더")).toBe("무선 핸드블렌더");
  });

  it("returns an empty string when nothing is left", () => {
    expect(shortenProductKeyword("1+1 특가 4.5L")).toBe("");
    expect(shortenProductKeyword("")).toBe("");
    expect(shortenProductKeyword("[세트] (블랙)")).toBe("");
  });

  it.each([
    "신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 대용량 4.5L 저소음",
    "OYEAH 저소음 에어프라이어 5.0L 시각화 대용량",
    "삼성 갤럭시 버즈3 프로 SM-R630 블루투스 이어폰",
    "원터치 텐트 4인용",
    "아이스박스 25L",
    "USB-C 멀티허브 7in1",
  ])("never leaves a digit: %s", (name) => {
    expect(shortenProductKeyword(name)).not.toMatch(/\d/);
  });

  it("keeps at most 4 tokens", () => {
    expect(shortenProductKeyword("가 나 다 라 마 바 사")).toBe("가 나 다 라");
  });

  it("is at most 30 characters for a long input of many short words", () => {
    const name = Array.from({ length: 40 }, (_, i) => "가나다라마바사아자차".slice(0, 2 + (i % 8))).join(" ");
    const out = shortenProductKeyword(name);
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out.length).toBeGreaterThan(0);
  });

  it("cuts to 30 characters on a token boundary (never mid-word)", () => {
    const a = "가나다라마바사아자차카"; // 11
    const b = "타파하가나다라마바사아"; // 11
    const c = "자차카타파하가나다라"; // 10
    const d = "마바사아자차카타파하"; // 10
    // a + b = 23 chars; adding c would make 34 > 30.
    expect(shortenProductKeyword(`${a} ${b} ${c} ${d}`)).toBe(`${a} ${b}`);
  });
});
