import type { CheckId } from "@repo/content";

/** Short check names for badges in the review queue. */
export const CHECK_LABELS: Record<CheckId, string> = {
  disclosure: "대가성 문구",
  forbidden_words: "금지어",
  numbers: "숫자",
  similarity: "유사도",
  price_basis: "가격 기준일",
};
