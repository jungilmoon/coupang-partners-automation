// Replaces forbidden words with a plain word that fits the sentence. Browser-safe: type imports only.
// Only "무조건" has a safe substitute, and only in questions, partial negations and "check first"
// advice. Price, effect and health claims ("최저가 보장", "부작용 없",
// "치료 효과", ...) are factual claims: a synonym would keep the false claim and slip past the check,
// so they stay blocked for a person.
import type { GuideDraft } from "./draft-schema";

export interface WordReplacement {
  from: string;
  to: string;
  /** The sentence after the change. */
  sentence: string;
}

const UNCONDITIONAL = /(?<![가-힣])무조건(?![가-힣])/g;

/** Price, rank, effect, health and buying claims: never reworded, whatever the sentence form. */
const RISKY =
  /최저가|할인|\d+\s*위|일위|최고|보장|효과|효능|치료|완치|통증|낫|예방|안전|부작용|문제|실패|만족|추천|구매|구입|주문|사세요|사야|않나요|않을까/;

/**
 * A plain word for sentence forms that make no claim, or null to leave the word blocked for a person.
 * An allowlist on purpose: softening a flat claim ("대체로 좋습니다") would only hide it from the check.
 * `rest`: what follows the word in its sentence, including the end mark.
 */
function substituteFor(sentence: string, rest: string): string | null {
  if (RISKY.test(sentence)) return null;
  if (/기보다|지 마세요|지 말/.test(rest)) return "무작정"; // 무작정 큰 것을 고르기보다
  if (rest.endsWith("?")) return "항상"; // 항상 따뜻한가요?
  if (/(?:것은|것이|건|게) (?:아니|아닙|아닌)|다고 (?:할|볼) 수(?:는)? 없/.test(rest)) return "항상"; // 항상 좋은 것은 아닙니다
  if (/(?:확인|비교|측정|체크)(?:해 ?보|하)세요|(?:살펴보|재)세요/.test(rest)) return "되도록"; // 되도록 먼저 확인하세요
  return null;
}

export function replaceForbiddenWords(text: string): { text: string; replaced: WordReplacement[] } {
  const replaced: WordReplacement[] = [];
  const next = text.replace(UNCONDITIONAL, (from: string, at: number) => {
    const tail = text.slice(at + from.length);
    const rest = /^[^.!?\n]*[.!?]?/.exec(tail)![0];
    const head = /[^.!?\n]*$/.exec(text.slice(0, at))![0].trimStart();
    const to = substituteFor(head + from + rest, rest);
    if (to === null) return from;
    replaced.push({ from, to, sentence: `${head}${to}${rest}` });
    return to;
  });
  return { text: next, replaced };
}

/** Applies replaceForbiddenWords to every text of the draft. Returns the same object when nothing changed. */
export function fixForbiddenWords(draft: GuideDraft): { draft: GuideDraft; replaced: WordReplacement[] } {
  const replaced: WordReplacement[] = [];
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const r = replaceForbiddenWords(v);
      replaced.push(...r.replaced);
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const next = walk(draft) as GuideDraft;
  return { draft: replaced.length > 0 ? next : draft, replaced };
}
