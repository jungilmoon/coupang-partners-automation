import { describe, expect, it, vi } from "vitest";
import { DISCLOSURE_TEXT } from "../disclosure";
import type { GuideDraft } from "../draft-schema";
import { makeDraft, makeInput } from "../test-fixtures";
import { collectText } from "../text";
import {
  allChecksPassed,
  checkDisclosure,
  checkForbiddenWords,
  checkNumbers,
  checkPriceBasis,
  checkSimilarity,
  FORBIDDEN_WORDS,
  hasMoney,
  runChecks,
  type CheckResult,
} from "./index";

/** Returns a copy of the draft with `sentence` appended to the pros of product `index`. */
function withPro(draft: GuideDraft, sentence: string, index = 0): GuideDraft {
  return {
    ...draft,
    products: draft.products.map((p, i) => (i === index ? { ...p, pros: [...p.pros, sentence] } : p)),
  };
}

const KOREAN = /[가-힣]/;

describe("checkDisclosure", () => {
  it("passes when the body starts with DISCLOSURE_TEXT", () => {
    const r = checkDisclosure(`${DISCLOSURE_TEXT}\n\n본문`);
    expect(r).toMatchObject({ id: "disclosure", passed: true, issues: [] });
    expect(r.label).toMatch(KOREAN);
  });

  it("fails when the disclosure is missing", () => {
    const r = checkDisclosure("본문만 있는 글");
    expect(r.passed).toBe(false);
    expect(r.issues.length).toBeGreaterThan(0);
  });

  it("fails when the disclosure is only at the bottom", () => {
    expect(checkDisclosure(`본문\n\n${DISCLOSURE_TEXT}`).passed).toBe(false);
  });
});

describe("checkForbiddenWords", () => {
  // 2026-12-11 production: a draft said "5번 상품과 이름이 같아…", exposing an internal product id.
  it.each([
    "5번 상품과 이름이 같아 차이를 알기 어렵습니다.",
    "12 번 상품은 로켓배송입니다.",
    "상품 ID 7을 보세요.",
    "상품번호 3 확인",
    "productId 5의 장점",
  ])("rejects an internal product reference: %s", (text) => {
    const r = checkForbiddenWords(text);
    expect(r.passed).toBe(false);
    expect(r.issues.join(" ")).toContain("상품 번호");
  });

  it.each(["첫 번째 상품은 용량이 큽니다.", "두 상품 모두 로켓배송입니다.", "1위 상품", "3번 세탁해도 괜찮습니다."])(
    "allows ordinary wording: %s",
    (text) => {
      expect(checkForbiddenWords(text).passed).toBe(true);
    },
  );

  it("includes the required forbidden phrases", () => {
    for (const w of ["최저가 보장", "무조건", "부작용 없", "100% 효과"]) {
      expect(FORBIDDEN_WORDS).toContain(w);
    }
  });

  it("passes clean text", () => {
    const r = checkForbiddenWords("세척이 쉬운 편입니다.");
    expect(r).toMatchObject({ id: "forbidden_words", passed: true, issues: [] });
    expect(r.label).toMatch(KOREAN);
  });

  it("fails and names each forbidden word found", () => {
    const r = checkForbiddenWords("이 제품은 무조건 사야 합니다. 최저가 보장!");
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("무조건"))).toBe(true);
    expect(r.issues.some((s) => s.includes("최저가 보장"))).toBe(true);
  });

  it("catches prefix phrases like 부작용 없음 / 부작용 없는", () => {
    expect(checkForbiddenWords("부작용 없는 순한 제품").passed).toBe(false);
    expect(checkForbiddenWords("100% 효과를 봤어요").passed).toBe(false);
  });

  it("flags disclosure-like sentences so the LLM cannot write its own version of the disclosure", () => {
    expect(checkForbiddenWords("이 글은 쿠팡 파트너스 활동으로 작성되었습니다").passed).toBe(false);
    expect(checkForbiddenWords("일정액의 수수료를 제공받습니다").passed).toBe(false);
  });

  it("accepts a custom word list", () => {
    expect(checkForbiddenWords("특급 추천", ["특급"]).passed).toBe(false);
    expect(checkForbiddenWords("무조건 추천", ["특급"]).passed).toBe(true);
  });
});

describe("checkNumbers", () => {
  const input = makeInput();

  it("passes a draft with no numbers", () => {
    const r = checkNumbers(makeDraft(), input);
    expect(r).toMatchObject({ id: "numbers", passed: true, issues: [] });
    expect(r.label).toMatch(KOREAN);
  });

  it("passes when the draft mentions the correct DB price", () => {
    expect(checkNumbers(withPro(makeDraft(), "39,900원이면 충분히 합리적입니다."), input).passed).toBe(true);
    expect(checkNumbers(withPro(makeDraft(), "39900원대 제품입니다."), input).passed).toBe(true);
  });

  it("passes a price that belongs to another input product", () => {
    expect(checkNumbers(withPro(makeDraft(), "31,900원짜리 전기포트와 비교하면"), input).passed).toBe(true);
  });

  it("fails a wrong price and reports it formatted as N,NNN원", () => {
    const r = checkNumbers(withPro(makeDraft(), "지금 29,900원에 살 수 있습니다."), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("29,900원"))).toBe(true);
  });

  it("fails a wrong price written without commas", () => {
    const r = checkNumbers(withPro(makeDraft(), "29900원 특가"), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("29,900원"))).toBe(true);
  });

  it("understands 만 원 amounts", () => {
    const r = checkNumbers(withPro(makeDraft(), "3만 원대 가성비 제품"), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("30,000원"))).toBe(true);

    const r2 = checkNumbers(withPro(makeDraft(), "3.5만원이면 삽니다"), input);
    expect(r2.passed).toBe(false);
    expect(r2.issues.some((s) => s.includes("35,000원"))).toBe(true);

    const priced = makeInput({
      products: makeInput().products.map((p, i) => (i === 0 ? { ...p, price: 35000 } : p)),
    });
    expect(checkNumbers(withPro(makeDraft(), "3.5만원이면 삽니다"), priced).passed).toBe(true);
  });

  it("does not allow a price amount just because the digits appear in a product name", () => {
    // "에어프라이어 5L" contains 5, but 5원 is not a DB price.
    expect(checkNumbers(withPro(makeDraft(), "단돈 5원"), input).passed).toBe(false);
  });

  it("fails an invented spec number and names it", () => {
    const r = checkNumbers(withPro(makeDraft(), "소비전력은 1400W입니다."), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("1400") || s.includes("1,400"))).toBe(true);
  });

  it("allows a number that appears in a product name, regardless of comma formatting", () => {
    const withBattery = makeInput({
      products: [
        ...makeInput().products,
        { productId: 104, name: "보조배터리 20000mAh", price: 25900, isRocket: true, triedByMe: false, linkId: 204 },
      ],
    });
    const draft = withPro(makeDraft([101, 102, 103, 104]), "20,000mAh 용량이라 하루 종일 씁니다.", 3);
    expect(checkNumbers(draft, withBattery).passed).toBe(true);
  });

  it("allows decimal numbers from product names (1.7L)", () => {
    expect(checkNumbers(withPro(makeDraft(), "1.7L 용량은 가족용으로 충분합니다.", 1), input).passed).toBe(true);
  });

  it("allows numbers that appear in the topic or notes", () => {
    const withNotes = makeInput({ notes: "소음 50dB 이하 제품 위주" });
    expect(checkNumbers(withPro(makeDraft(), "50dB 이하로 조용합니다."), withNotes).passed).toBe(true);
    expect(checkNumbers(withPro(makeDraft(), "50dB 이하로 조용합니다."), input).passed).toBe(false);
  });

  it("allows small ordinals from 1 up to the number of products", () => {
    expect(checkNumbers(withPro(makeDraft(), "3가지 제품 중 2위입니다."), input).passed).toBe(true);
    const r = checkNumbers(withPro(makeDraft(), "7가지 제품을 비교했습니다."), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("7"))).toBe(true);
  });

  it("allows small numbers only as counts or ranks (N가지, N위, N번째, N선, N개)", () => {
    for (const ok of ["2번째 상품", "추천 3선", "2개 모두"]) {
      expect(checkNumbers(withPro(makeDraft(), ok), input).passed, ok).toBe(true);
    }
    for (const bad of ["2년 무상 AS", "3배 빠릅니다", "2% 할인", "3시간 사용"]) {
      expect(checkNumbers(withPro(makeDraft(), bad), input).passed, bad).toBe(false);
    }
  });

  it("reads mixed 만/천 amounts like 4만9천원", () => {
    const r = checkNumbers(withPro(makeDraft(), "4만9천원에 판매 중"), input);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("49,000원"))).toBe(true);
    expect(checkNumbers(withPro(makeDraft(), "3만8천8백원"), input).passed).toBe(false);
  });

  it("fails price wording that cannot be checked against the DB (한글 금액, 가격대)", () => {
    for (const bad of ["삼만 원이면 충분", "만원대 제품", "3만원대 가성비", "4만 원 이하"]) {
      expect(checkNumbers(withPro(makeDraft(), bad), input).passed, bad).toBe(false);
    }
  });

  it("scans every LLM-written field (summary, criteria, comparison, faq)", () => {
    const base = makeDraft();
    const cases: GuideDraft[] = [
      { ...base, summary: "1400W 고출력 제품 정리" },
      { ...base, criteria: [{ name: "출력", description: "1400W 이상을 고르세요" }] },
      { ...base, comparison: { columns: ["출력"], rows: [{ productId: 101, cells: ["1400W"] }] } },
      { ...base, faq: [{ q: "얼마인가요?", a: "29,900원입니다." }] },
      { ...base, title: "29,900원대 에어프라이어 추천" },
      { ...base, products: base.products.map((p, i) => (i === 0 ? { ...p, bestFor: "1400W가 필요한 분" } : p)) },
    ];
    for (const draft of cases) expect(checkNumbers(draft, input).passed).toBe(false);
  });

  it("ignores non-string fields such as productId", () => {
    // productIds 101..103 are not in any input text, but they are not LLM prose.
    expect(checkNumbers(makeDraft(), input).passed).toBe(true);
  });
});

describe("hasMoney", () => {
  it.each(["9,900원", "구천구백 원", "구천구백 원인데", "구천구백원인데요", "오백 원인", "만 원대"])("finds %s", (t) => expect(hasMoney(t)).toBe(true));
  it.each(["백 원형 접시", "한 장이면 끝", "원인을 찾아요"])("leaves %s", (t) => expect(hasMoney(t)).toBe(false));
});

describe("checkSimilarity", () => {
  const text = collectText(makeDraft());

  it("passes when there are no other posts", () => {
    const r = checkSimilarity(text, []);
    expect(r).toMatchObject({ id: "similarity", passed: true, issues: [] });
    expect(r.label).toMatch(KOREAN);
  });

  it("passes when existing posts are different", () => {
    expect(checkSimilarity(text, [{ postId: 1, text: "동계 캠핑 텐트와 침낭을 고르는 기준" }]).passed).toBe(true);
  });

  it("fails when an existing post is too similar and names its postId", () => {
    const r = checkSimilarity(text, [
      { postId: 1, text: "동계 캠핑 텐트와 침낭을 고르는 기준" },
      { postId: 42, text },
    ]);
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("42"))).toBe(true);
  });

  it("fails at exactly the threshold", () => {
    expect(checkSimilarity("abcd", [{ postId: 5, text: "bcde" }], 1 / 3).passed).toBe(false);
    expect(checkSimilarity("abcd", [{ postId: 5, text: "bcde" }], 0.34).passed).toBe(true);
  });
});

describe("checkPriceBasis", () => {
  // makeInput() has priceBasisDate 2026-11-25. 2026-11-27T03:00Z is 2026-11-27 12:00 KST.
  const NOW = new Date("2026-11-27T03:00:00Z");
  const products = makeInput().products.map((p) => ({ name: p.name }));

  it("passes a recent basis date with available products, labelled 가격 기준일", () => {
    const r = checkPriceBasis({ priceBasisDate: "2026-11-25", products, now: NOW });
    expect(r).toEqual({ id: "price_basis", label: "가격 기준일", passed: true, issues: [] });
  });

  it("treats isAvailable undefined or true as available", () => {
    const r = checkPriceBasis({
      priceBasisDate: "2026-11-25",
      products: [{ name: "A" }, { name: "B", isAvailable: true }],
      now: NOW,
    });
    expect(r.passed).toBe(true);
  });

  it("fails when the basis date is missing (null or empty)", () => {
    for (const priceBasisDate of [null, ""]) {
      const r = checkPriceBasis({ priceBasisDate, products, now: NOW });
      expect(r.passed).toBe(false);
      expect(r.issues.length).toBeGreaterThan(0);
    }
  });

  it("passes a basis date exactly 7 days old and fails one 8 days old", () => {
    expect(checkPriceBasis({ priceBasisDate: "2026-11-20", products, now: NOW }).passed).toBe(true);
    const r = checkPriceBasis({ priceBasisDate: "2026-11-19", products, now: NOW });
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("2026-11-19"))).toBe(true);
  });

  it("counts days in KST, not UTC", () => {
    // 2026-11-27T15:30Z is already 2026-11-28 00:30 KST, so 2026-11-20 is 8 days old.
    const lateNight = new Date("2026-11-27T15:30:00Z");
    expect(checkPriceBasis({ priceBasisDate: "2026-11-20", products, now: lateNight }).passed).toBe(false);
    expect(checkPriceBasis({ priceBasisDate: "2026-11-21", products, now: lateNight }).passed).toBe(true);
    // 2026-11-27T14:59Z is still 2026-11-27 23:59 KST.
    const beforeMidnight = new Date("2026-11-27T14:59:00Z");
    expect(checkPriceBasis({ priceBasisDate: "2026-11-20", products, now: beforeMidnight }).passed).toBe(true);
  });

  it("respects a custom maxAgeDays", () => {
    expect(checkPriceBasis({ priceBasisDate: "2026-11-25", products, now: NOW }, 1).passed).toBe(false);
    expect(checkPriceBasis({ priceBasisDate: "2026-11-26", products, now: NOW }, 1).passed).toBe(true);
  });

  it("fails and names each sold-out product", () => {
    const r = checkPriceBasis({
      priceBasisDate: "2026-11-25",
      products: [
        { name: "에어프라이어 5L" },
        { name: "전기포트 1.7L", isAvailable: false },
        { name: "무선 핸드블렌더", isAvailable: false },
      ],
      now: NOW,
    });
    expect(r.passed).toBe(false);
    expect(r.issues.some((s) => s.includes("전기포트 1.7L"))).toBe(true);
    expect(r.issues.some((s) => s.includes("무선 핸드블렌더"))).toBe(true);
    expect(r.issues.some((s) => s.includes("에어프라이어 5L"))).toBe(false);
  });

  it("reports both a stale date and a sold-out product", () => {
    const r = checkPriceBasis({
      priceBasisDate: "2026-11-01",
      products: [{ name: "품절 상품", isAvailable: false }],
      now: NOW,
    });
    expect(r.issues.length).toBeGreaterThanOrEqual(2);
  });
});

describe("runChecks", () => {
  const input = makeInput();
  const existingPosts = [{ postId: 1, text: "동계 캠핑 텐트와 침낭을 고르는 기준과 추천" }];
  // makeInput() has priceBasisDate 2026-11-25; fixed clock so the price basis check is deterministic.
  const now = new Date("2026-11-27T03:00:00Z");

  it("returns the five checks in order", () => {
    const results = runChecks({ draft: makeDraft(), input, existingPosts, now });
    expect(results.map((r) => r.id)).toEqual(["disclosure", "forbidden_words", "numbers", "similarity", "price_basis"]);
    for (const r of results) expect(r.label).toMatch(KOREAN);
  });

  it("fails the price basis check for a stale basis date", () => {
    const results = runChecks({ draft: makeDraft(), input, existingPosts, now: new Date("2026-12-10T03:00:00Z") });
    expect(results.find((r) => r.id === "price_basis")!.passed).toBe(false);
    expect(allChecksPassed(results)).toBe(false);
  });

  it("fails the price basis check when an input product is sold out", () => {
    const soldOut = makeInput({
      products: makeInput().products.map((p, i) => (i === 1 ? { ...p, isAvailable: false } : p)),
    });
    const results = runChecks({ draft: makeDraft(), input: soldOut, existingPosts, now });
    const pb = results.find((r) => r.id === "price_basis")!;
    expect(pb.passed).toBe(false);
    expect(pb.issues.some((s) => s.includes("전기포트 1.7L"))).toBe(true);
  });

  it("defaults now to the current time", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-10T03:00:00Z"));
      const stale = runChecks({ draft: makeDraft(), input, existingPosts });
      expect(stale.find((r) => r.id === "price_basis")!.passed).toBe(false);
      vi.setSystemTime(new Date("2026-11-27T03:00:00Z"));
      const fresh = runChecks({ draft: makeDraft(), input, existingPosts });
      expect(fresh.find((r) => r.id === "price_basis")!.passed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flags forbidden words in the draft", () => {
    const results = runChecks({ draft: withPro(makeDraft(), "무조건 사세요."), input, existingPosts, now });
    expect(results.find((r) => r.id === "forbidden_words")!.passed).toBe(false);
    expect(allChecksPassed(results)).toBe(false);
  });

  it("flags a draft that duplicates an existing post", () => {
    const draft = makeDraft();
    const results = runChecks({ draft, input, existingPosts: [{ postId: 4242, text: collectText(draft) }], now });
    const sim = results.find((r) => r.id === "similarity")!;
    expect(sim.passed).toBe(false);
    expect(sim.issues.some((s) => s.includes("4242"))).toBe(true);
  });

  it("checks the disclosure on the rendered body, so it always passes for a generated draft", () => {
    const results = runChecks({ draft: makeDraft(), input, existingPosts: [], now });
    expect(results[0]).toMatchObject({ id: "disclosure", passed: true });
  });

  // 4단계 완료 기준: 점검이 일부러 넣은 오류(틀린 가격)를 잡아낸다.
  it("ACCEPTANCE: a valid draft passes all checks, and an injected wrong price fails the numbers check", () => {
    const draft = makeDraft();
    const ok = runChecks({ draft, input, existingPosts, now });
    expect(ok.map((r) => [r.id, r.passed])).toEqual([
      ["disclosure", true],
      ["forbidden_words", true],
      ["numbers", true],
      ["similarity", true],
      ["price_basis", true],
    ]);
    expect(allChecksPassed(ok)).toBe(true);

    // DB price of product 101 is 39,900원; the injected sentence says 29,900원.
    const broken = withPro(draft, "지금 29,900원에 살 수 있습니다.", 0);
    const bad = runChecks({ draft: broken, input, existingPosts, now });
    const numbers = bad.find((r) => r.id === "numbers")!;
    expect(numbers.passed).toBe(false);
    expect(numbers.issues.some((s) => s.includes("29,900원"))).toBe(true);
    expect(allChecksPassed(bad)).toBe(false);
  });
});

describe("allChecksPassed", () => {
  const pass = (id: CheckResult["id"]): CheckResult => ({ id, label: "점검", passed: true, issues: [] });

  it("is true when every check passed", () => {
    expect(allChecksPassed([pass("disclosure"), pass("numbers")])).toBe(true);
  });

  it("is false when any check failed", () => {
    expect(allChecksPassed([pass("disclosure"), { ...pass("numbers"), passed: false, issues: ["x"] }])).toBe(false);
  });
});
