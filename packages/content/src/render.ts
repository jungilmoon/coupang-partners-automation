// Plain-text body used by the checks (and as a reference layout for the step-6 template).
// The disclosure is fixed at the top by the template; the LLM never writes it.
import { DISCLOSURE_TEXT } from "./disclosure";
import type { GuideDraft } from "./draft-schema";
import { formatWon } from "./text";
import type { DraftInput } from "./types";

export function priceLabel(price: number, basisDate: string): string {
  return `${formatWon(price)} (${basisDate} 기준, 변동될 수 있음)`;
}

export function renderDraftText(draft: GuideDraft, input: DraftInput): string {
  const byId = new Map(input.products.map((p) => [p.productId, p]));
  const lines: string[] = [DISCLOSURE_TEXT, "", draft.summary, "", "## 고르는 기준"];
  for (const c of draft.criteria) lines.push(`- ${c.name}: ${c.description}`);

  draft.products.forEach((entry, i) => {
    const product = byId.get(entry.productId);
    if (!product) return;
    lines.push("", `## ${i + 1}. ${product.name}`, `가격: ${priceLabel(product.price, input.priceBasisDate)}`);
    lines.push(`추천 대상: ${entry.bestFor}`);
    lines.push("장점:", ...entry.pros.map((p) => `- ${p}`));
    lines.push("단점:", ...entry.cons.map((c) => `- ${c}`));
  });

  lines.push("", "## 한눈에 비교", ["상품", ...draft.comparison.columns].join(" | "));
  for (const row of draft.comparison.rows) {
    lines.push([byId.get(row.productId)?.name ?? "", ...row.cells].join(" | "));
  }

  lines.push("", "## 자주 묻는 질문");
  for (const f of draft.faq) lines.push(`Q. ${f.q}`, `A. ${f.a}`);
  return lines.join("\n");
}
