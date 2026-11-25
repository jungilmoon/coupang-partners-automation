/**
 * Mandatory Coupang Partners disclosure (FTC 「추천·보증 등에 관한 표시·광고 심사지침」).
 * Must appear directly under the title, at the very top of the body.
 * A disclosure only at the bottom or in comments does not count.
 */
export const DISCLOSURE_TEXT =
  "이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";

/** True when the body begins with the disclosure (leading whitespace ignored). */
export function hasDisclosure(body: string): boolean {
  return body.trimStart().startsWith(DISCLOSURE_TEXT);
}
