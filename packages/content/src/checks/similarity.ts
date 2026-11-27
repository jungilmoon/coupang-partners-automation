import { similarity } from "../text";
import { result, type CheckResult } from "./types";

export const SIMILARITY_THRESHOLD = 0.5;

export function checkSimilarity(
  text: string,
  others: { postId: number; text: string }[],
  threshold = SIMILARITY_THRESHOLD,
): CheckResult {
  const issues = others
    .map((o) => ({ postId: o.postId, score: similarity(text, o.text) }))
    .filter((o) => o.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .map((o) => `글 #${o.postId}와 유사도 ${o.score.toFixed(2)} (기준 ${threshold})`);
  return result("similarity", "기존 글과의 유사도", issues);
}
