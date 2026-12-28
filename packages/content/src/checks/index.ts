import type { GuideDraft } from "../draft-schema";
import { renderDraftText } from "../render";
import { collectText } from "../text";
import type { DraftInput } from "../types";
import { checkDisclosure } from "./disclosure";
import { checkForbiddenWords } from "./forbidden";
import { checkNumbers } from "./numbers";
import { checkPriceBasis } from "./price-basis";
import { checkSimilarity } from "./similarity";
import type { CheckResult } from "./types";

export type { CheckId, CheckResult } from "./types";
export { checkDisclosure } from "./disclosure";
export { FORBIDDEN_WORDS, checkForbiddenWords } from "./forbidden";
export { checkNumbers, extractMoney, extractNumbers, hasMoney } from "./numbers";
export { SIMILARITY_THRESHOLD, checkSimilarity } from "./similarity";
export { PRICE_BASIS_MAX_AGE_DAYS, checkPriceBasis } from "./price-basis";

/** All automatic checks, in checklist order. Any failure locks the approve button (step 5). */
export function runChecks({
  draft,
  input,
  existingPosts,
  now = new Date(),
}: {
  draft: GuideDraft;
  input: DraftInput;
  existingPosts: { postId: number; text: string }[];
  now?: Date;
}): CheckResult[] {
  const llmText = collectText(draft);
  return [
    checkDisclosure(renderDraftText(draft, input)),
    checkForbiddenWords(llmText),
    checkNumbers(draft, input),
    checkSimilarity(llmText, existingPosts),
    checkPriceBasis({ priceBasisDate: input.priceBasisDate, products: input.products, now }),
  ];
}

export function allChecksPassed(results: CheckResult[]): boolean {
  return results.every((r) => r.passed);
}
