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

export function checkForbiddenWords(text: string, words: readonly string[] = FORBIDDEN_WORDS): CheckResult {
  const haystack = squash(text);
  const found = words.filter((w) => haystack.includes(squash(w)));
  return result(
    "forbidden_words",
    "금지어",
    found.map((w) => `금지어 "${w}"가 들어 있습니다.`),
  );
}
