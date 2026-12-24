// Phrase search over the editable fields of a guide draft (review screen). Browser-safe: no imports
// other than types.
import type { GuideDraft } from "./draft-schema";

export interface DraftField {
  /** Path in the draft, e.g. "faq.0.q". The editor puts it on the input as data-field. */
  key: string;
  label: string;
  /** Exactly what the input shows (pros and cons are one per line). */
  text: string;
}

export interface DraftMatch {
  key: string;
  label: string;
  start: number;
  end: number;
  before: string;
  match: string;
  after: string;
}

const CONTEXT_CHARS = 20;

export function draftFields(draft: GuideDraft, notes = ""): DraftField[] {
  return [
    { key: "title", label: "제목", text: draft.title },
    { key: "summary", label: "요약", text: draft.summary },
    ...draft.criteria.flatMap((c, i) => [
      { key: `criteria.${i}.name`, label: `고르는 기준 ${i + 1} 이름`, text: c.name },
      { key: `criteria.${i}.description`, label: `고르는 기준 ${i + 1} 설명`, text: c.description },
    ]),
    ...draft.products.flatMap((p, i) => [
      { key: `products.${i}.bestFor`, label: `상품 ${i + 1} 추천 대상`, text: p.bestFor },
      { key: `products.${i}.pros`, label: `상품 ${i + 1} 장점`, text: p.pros.join("\n") },
      { key: `products.${i}.cons`, label: `상품 ${i + 1} 단점`, text: p.cons.join("\n") },
    ]),
    ...draft.comparison.columns.map((c, i) => ({ key: `columns.${i}`, label: `비교표 ${i + 1}열 이름`, text: c })),
    ...draft.comparison.rows.flatMap((r, i) =>
      r.cells.map((c, j) => ({ key: `rows.${i}.${j}`, label: `비교표 ${i + 1}행 ${j + 1}열`, text: c })),
    ),
    ...draft.faq.flatMap((f, i) => [
      { key: `faq.${i}.q`, label: `자주 묻는 질문 ${i + 1} 질문`, text: f.q },
      { key: `faq.${i}.a`, label: `자주 묻는 질문 ${i + 1} 답변`, text: f.a },
    ]),
    { key: "notes", label: "내 경험 메모", text: notes },
  ];
}

/** Finds a phrase ignoring case and spaces, like the forbidden-word check does. */
export function searchDraft(draft: GuideDraft, notes: string, query: string): DraftMatch[] {
  const chars = [...query.replace(/\s+/g, "")];
  if (chars.length === 0) return [];
  const re = new RegExp(chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"), "gi");
  return draftFields(draft, notes).flatMap(({ key, label, text }) =>
    [...text.matchAll(re)].map((m) => {
      const start = m.index;
      const end = start + m[0].length;
      return {
        key,
        label,
        start,
        end,
        before: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
        match: m[0],
        after: text.slice(end, end + CONTEXT_CHARS),
      };
    }),
  );
}
