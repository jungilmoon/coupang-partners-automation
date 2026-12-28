// Text layout of the ad scenes: a small first line and a big second line, sized to fit. Pure.

/** Rough width in em of the heavy Korean font: Hangul is 1, digits and Latin about 0.6. */
export function textEm(text: string): number {
  return [...text].reduce((n, c) => n + (/\s/.test(c) ? 0.28 : /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/.test(c) ? 0.94 : /[.,!?']/.test(c) ? 0.35 : 0.64), 0);
}

export const fitFont = (text: string, width: number, max: number) => Math.floor(Math.min(max, width / Math.max(1, textEm(text))));

/** "행주는 매번 빨아 쓰기 번거롭고" → ["행주는 매번", "빨아 쓰기 번거롭고"]; a short text stays on the big line. */
export function splitAdText(text: string): { small: string; big: string } {
  const words = text.trim().split(/\s+/);
  if (words.length < 2 || [...text].length <= 7) return { small: "", big: words.join(" ") };
  let best = 1;
  let gap = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = [...words.slice(0, i).join("")].length;
    const b = [...words.slice(i).join("")].length;
    // Even lines, leaning to a longer big one.
    // "한 장", "안 보여요": a one-syllable word belongs to the next one, "이럴 땐" to the one before.
    const d = Math.abs(a - b) + (a > b ? 2.5 : 0) + (/^(?![땐때적수것게건])[가-힣]$/.test(words[i - 1]!) ? 6 : 0) + (/^(땐|때|적|수|것|게|건)$/.test(words[i]!) ? 6 : 0);
    if (d < gap) [gap, best] = [d, i];
  }
  return { small: words.slice(0, best).join(" "), big: words.slice(best).join(" ") };
}

/** "250매 × 12롤" → numbers apart from their units, so they can be coloured. */
export const splitNumbers = (text: string) => text.split(/(\d[\d,.]*)/).filter(Boolean).map((t) => ({ text: t, number: /^\d/.test(t) }));

/** The words before the product's name in the reveal line ("바로, 모나리자 다용도!" → "바로,"), when short enough to show. */
export function revealLead(narration: string, spokenName: string): string {
  const at = narration.indexOf(spokenName);
  const lead = at > 0 ? narration.slice(0, at).trim() : "";
  return lead && [...lead].length <= 14 ? lead : "바로,";
}
