// No imports: used by the script assembly and by QA (video-qa.ts) without import cycles.

/** Korean names of Latin letters, as TTS reads an initialism ("EZn" → 이지엔). */
const LETTER_NAMES: Readonly<Record<string, string[]>> = {
  a: ["에이"], b: ["비"], c: ["씨", "시"], d: ["디"], e: ["이"], f: ["에프"], g: ["지", "쥐"], h: ["에이치", "에치"],
  i: ["아이"], j: ["제이"], k: ["케이"], l: ["엘"], m: ["엠"], n: ["엔"], o: ["오"], p: ["피"], q: ["큐"], r: ["알"],
  s: ["에스"], t: ["티"], u: ["유"], v: ["브이", "비"], w: ["더블유"], x: ["엑스"], y: ["와이"], z: ["지", "제트", "젯"],
};

/** Does `hangul` start with the letter-by-letter reading of `latin`? */
function readsLetters(latin: string, hangul: string): boolean {
  const go = (i: number, rest: string): boolean => {
    if (i === latin.length) return true;
    return (LETTER_NAMES[latin[i]!.toLowerCase()] ?? []).some((r) => rest.startsWith(r) && go(i + 1, rest.slice(r.length)));
  };
  return /^[A-Za-z]{1,5}$/.test(latin) && go(0, hangul);
}

/**
 * How a name is read aloud: an initialism followed by its own Hangul reading ("EZn이지엔") is
 * said once, in Hangul ("이지엔"). Otherwise TTS reads the letters and then the Hangul — "이지엔
 * 이지엔", caught by QA on 9TJ (2026-12-18). Captions keep the written name.
 */
export function sayableName(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => {
      const m = w.match(/^([A-Za-z]+)([가-힣].*)$/);
      return m && readsLetters(m[1]!, m[2]!) ? m[2]! : w;
    })
    .join(" ")
    .trim();
}

/** The ways a product name may appear in a transcript: as said ("이지엔 플러스") or as written ("EZn 플러스"). */
export function nameVariants(name: string): string[] {
  const said = sayableName(name);
  const latin = name
    .split(/\s+/)
    .map((w) => w.match(/^([A-Za-z]+)[가-힣]/)?.[1] ?? w)
    .join(" ");
  return [...new Set([said, name, latin])];
}
