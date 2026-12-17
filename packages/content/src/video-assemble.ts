// Free video scripts (2026-12-17): assembled from the published guide's own text, with no LLM
// call. The guide was already written, checked and approved, so the script reuses its summary,
// criteria and per-product bestFor/pros. Sentences with numbers that are not in the title or the
// product names are skipped, and the result must pass the same validateVideoScript as LLM scripts.
import { checkForbiddenWords, extractMoney, extractNumbers } from "./checks";
import { shortenProductKeyword } from "./coupang-categories";
import {
  NARRATION_CHARS_PER_SEC,
  VIDEO_SCRIPT_MAX_SEC,
  VideoScriptError,
  validateVideoScript,
  type VideoScene,
  type VideoScript,
  type VideoScriptInput,
} from "./videos";

/** intro + 6 product scenes is the 7-scene maximum (no room for a summary). */
export const MAX_ASSEMBLED_PRODUCTS = 6;
export const ASSEMBLED_SCRIPT_MODEL = "guide-assembly";

const ORDINALS = ["첫 번째", "두 번째", "세 번째", "네 번째", "다섯 번째", "여섯 번째"];
const MIN_SCENES = 5;
const MAX_SCENES = 7;
const LIMITS = { hook: 40, narration: 120, caption: 24 };
const FILLERS = [
  { narration: "어디서 얼마나 자주 쓸지 먼저 정하면 필요한 기능이 분명해져요.", caption: "쓰임새부터 정하기" },
  { narration: "세척과 보관이 편한지도 함께 살펴보세요.", caption: "관리 방법 확인" },
  { narration: "받는 시점과 교환 조건도 미리 확인해 두면 좋아요.", caption: "배송과 교환 확인" },
];

const len = (s: string) => [...s].length;

/** Cuts at a word boundary (no ellipsis: narration is read aloud). */
function clip(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (len(t) <= max) return t;
  let out = "";
  for (const word of t.split(" ")) {
    const next = out ? `${out} ${word}` : word;
    if (len(next) > max) break;
    out = next;
  }
  return out || [...t].slice(0, max).join("");
}

const sentences = (text: string | undefined) =>
  (text ?? "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

const stripEnd = (s: string) => s.trim().replace(/[.!?。]+$/, "");

export function assembleVideoScript(input: VideoScriptInput): VideoScript {
  const { post, products } = input;
  if (products.length === 0) throw new VideoScriptError("상품이 없는 글로는 영상 대본을 만들 수 없습니다.");
  if (products.length > MAX_ASSEMBLED_PRODUCTS) {
    throw new VideoScriptError(`상품이 ${products.length}개라 장면 ${MAX_SCENES}개 안에 모두 넣을 수 없습니다(최대 ${MAX_ASSEMBLED_PRODUCTS}개).`);
  }

  const allowed = new Set(extractNumbers([post.title, ...products.map((p) => p.name)].join("\n")));
  const safe = (text: string) =>
    text.length > 0 &&
    extractMoney(text).length === 0 &&
    !/[만천]\s*원/.test(text) &&
    extractNumbers(text).every((n) => allowed.has(n)) &&
    checkForbiddenWords(text).passed;
  const firstSafe = (list: string[]) => list.find(safe);

  const criteria = post.criteria.filter((c) => safe(c.name) && safe(c.description));
  const introText = sentences(post.summary).filter(safe);

  const build = (level: number): VideoScript => {
    const cap = level >= 2 ? (level === 2 ? 45 : 30) : LIMITS.narration;
    const narr = (s: string) => clip(s, Math.min(cap, LIMITS.narration));
    const scenes: VideoScene[] = [];

    const intro = level >= 1 ? introText.slice(0, 1).join(" ") : introText.join(" ");
    scenes.push({
      kind: "intro",
      narration: narr(intro || "고르기 전에 확인할 점을 짧게 정리했어요."),
      caption: clip(safe(post.title) ? post.title : "고르기 전에 볼 점", LIMITS.caption),
    });

    products.forEach((p, i) => {
      const ord = ORDINALS[i]!;
      const bestFor = p.bestFor && safe(p.bestFor) ? stripEnd(p.bestFor) : null;
      const pro = level >= 1 ? undefined : firstSafe(p.pros ?? []);
      const lead = bestFor ? `${ord} 상품은 ${bestFor}에게 잘 맞아요.` : `${ord} 상품이에요.`;
      const name = shortenProductKeyword(p.name);
      scenes.push({
        kind: "product",
        productId: p.productId,
        narration: narr(pro ? `${lead} ${pro}` : lead),
        caption: clip(name && safe(name) ? name : `${ord} 상품`, LIMITS.caption),
      });
    });

    const withSummary = scenes.length < MAX_SCENES;
    const fillers = [
      ...criteria.map((c) => ({ narration: c.description, caption: c.name })),
      ...FILLERS,
    ];
    while (withSummary && scenes.length < MIN_SCENES - 1 && fillers.length > 0) {
      const f = fillers.shift()!;
      scenes.push({ kind: "compare", narration: narr(f.narration), caption: clip(f.caption, LIMITS.caption) });
    }

    if (withSummary) {
      const names = criteria.slice(0, 3).map((c) => stripEnd(c.name));
      scenes.push(
        names.length > 0
          ? {
              kind: "summary",
              narration: narr(`고를 때는 ${names.join(", ")}부터 확인하세요.`),
              caption: clip(`${names.slice(0, 2).join("·")} 확인`, LIMITS.caption),
            }
          : { kind: "summary", narration: "쓰임새를 먼저 정하고 상세 페이지에서 사양을 확인하세요.", caption: "쓰임새부터 정하기" },
      );
    }

    return { hook: clip(post.title, LIMITS.hook), scenes };
  };

  const budget = VIDEO_SCRIPT_MAX_SEC * NARRATION_CHARS_PER_SEC;
  const nonSpace = (s: VideoScript) => s.scenes.reduce((n, x) => n + len(x.narration.replace(/\s+/g, "")), 0);
  let script = build(0);
  for (let level = 1; level <= 3 && nonSpace(script) > budget; level++) script = build(level);
  return validateVideoScript(script, input);
}
