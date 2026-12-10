import { result, type CheckResult } from "./types";

/** Exaggerated or unverifiable claims (false/exaggerated advertising risk). Matched ignoring spaces. */
export const FORBIDDEN_WORDS: readonly string[] = Object.freeze([
  "최저가 보장",
  "최저가 보장제",
  "무조건",
  "100% 효과",
  "100% 만족",
  "부작용 없",
  "효과 보장",
  "완치",
  "질병 예방",
  "치료 효과",
  "지금 안 사면 손해",
  "역대급 최저가",
  "쿠팡 방문 후 더보기",
  // The disclosure is fixed by the template; the LLM must not write its own (possibly altered) version.
  "쿠팡 파트너스",
  "수수료를 제공",
]);

const squash = (s: string) => s.replace(/\s+/g, "");

/**
 * Internal product ids must never reach readers ("5번 상품", "상품 ID 7", "productId"): the draft
 * names products by their names. "3번 세탁" or "1위 상품" are ordinary wording and pass.
 */
const INTERNAL_PRODUCT_REF = [/\d+\s*번\s*상품/, /상품\s*(?:ID|아이디|번호)/i, /product\s*id/i];

export function checkForbiddenWords(text: string, words: readonly string[] = FORBIDDEN_WORDS): CheckResult {
  const haystack = squash(text);
  const found = words.filter((w) => haystack.includes(squash(w)));
  const issues = found.map((w) => `금지어 "${w}"가 들어 있습니다.`);
  const ref = INTERNAL_PRODUCT_REF.map((re) => re.exec(text)?.[0]).find(Boolean);
  if (ref) issues.push(`내부 상품 번호를 가리키는 표현 "${ref}"가 들어 있습니다. 상품 번호 대신 상품 이름으로 쓰세요.`);
  return result("forbidden_words", "금지어", issues);
}
