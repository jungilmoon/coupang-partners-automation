// Free video scripts: assembled from the published guide's own text, with no LLM call.
// Spoken-style rules (2026-12-18 operator request, docs/plan.md step 11): 해요체 throughout, no
// meta sentences ("가이드입니다", "상품명에 적힌"), products called by short spoken names, a different
// sentence frame per product, particles that follow the last syllable. Sentences that cannot be
// turned into spoken style, or that carry numbers missing from the title or product names, are
// skipped; the result must pass the same validateVideoScript as LLM scripts.
import { sayableName } from "./spoken-name";

export { sayableName };
import { checkForbiddenWords, extractMoney, extractNumbers } from "./checks";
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

const MIN_SCENES = 5;
const MAX_SCENES = 7;
const LIMITS = { hook: 40, narration: 120, caption: 24 };
const MAX_NAME = 16;

const len = (s: string) => [...s].length;

// --- Korean particles ---

const JOSA = {
  "은/는": ["은", "는"],
  "이/가": ["이", "가"],
  "을/를": ["을", "를"],
  "이라면/라면": ["이라면", "라면"],
  "이랑/랑": ["이랑", "랑"],
} as const;

/** True when the word's last sound has a final consonant (받침). Latin letters: by their usual Korean reading. */
function hasBatchim(word: string): boolean {
  const ch = word.trim().slice(-1);
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return /[lmnrLMNR0136780]$/.test(ch);
}

export function withJosa(word: string, josa: keyof typeof JOSA): string {
  const [withB, withoutB] = JOSA[josa];
  return `${word}${hasBatchim(word) ? withB : withoutB}`;
}

// --- Written style → spoken 해요체 ---

const ENDINGS: [string, string][] = [
  ["수 있습니다", "수 있어요"],
  ["있습니다", "있어요"],
  ["없습니다", "없어요"],
  ["좋습니다", "좋아요"],
  ["적습니다", "적어요"],
  ["많습니다", "많아요"],
  ["작습니다", "작아요"],
  ["넓습니다", "넓어요"],
  ["알맞습니다", "알맞아요"],
  ["맞습니다", "맞아요"],
  ["쉽습니다", "쉬워요"],
  ["어렵습니다", "어려워요"],
  ["가볍습니다", "가벼워요"],
  ["무겁습니다", "무거워요"],
  ["어울립니다", "어울려요"],
  ["줄어듭니다", "줄어요"],
  ["큽니다", "커요"],
  ["됩니다", "돼요"],
  ["합니다", "해요"],
  ["갑니다", "가요"],
  ["옵니다", "와요"],
  ["집니다", "져요"],
  ["납니다", "나요"],
];

/** "~합니다." → "~해요."; null when the ending is not one we can convert safely. */
export function toHaeyo(sentence: string): string | null {
  const s = sentence.trim().replace(/[.!。]+$/, "");
  if (!s || /[?？]$/.test(s)) return null;
  if (/요$/.test(s)) return `${s}.`;
  for (const [from, to] of ENDINGS) if (s.endsWith(from)) return `${s.slice(0, -from.length)}${to}.`;
  if (s.endsWith("입니다")) {
    const stem = s.slice(0, -3);
    return `${stem}${hasBatchim(stem) ? "이에요" : "예요"}.`;
  }
  return null;
}

/** Sentences written about the guide or the listing, not about using the product. */
const META = /가이드|상품명|라는 이름|이름의|로켓배송 상품|안내되어|소개되어|기대할 수|고려할 수|비교 대상|입력된|화면에|확인하도록/;

// --- Spoken product names ---

const PROMO = new Set(["백화점", "입점", "정품", "공식", "국내", "무료배송", "단독", "특가", "신상", "최신형", "new", "NEW"]);
/** Size and count units left over after the numbers are dropped ("591ml" → "ml"). */
const UNITS = /^(ml|mL|ML|l|L|g|kg|KG|mm|cm|m|p|P|X|x|개|개입|매|장|입|세트|구|종|팩|롤|ea|EA)$/;

function nameTokens(name: string): string[] {
  return name
    .split(",")[0]!
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "").replace(/^주식회사(?=.)/, ""))
    .filter((t) => t && !PROMO.has(t) && !UNITS.test(t) && !/\d/.test(t) && /\p{L}{1,}/u.test(t));
}

const titleTokens = (title: string) =>
  title
    .split(/[\s:·,/]+/)
    .map((t) => t.replace(/[^\p{L}]/gu, ""))
    .filter((t) => t && !/\d/.test(t));

/**
 * Short names to say out loud: brand + one telling word ("브릭글로 도톰형", "EZn이지엔 플러스").
 * Same-brand products get the word that tells them apart; names never repeat.
 */
export function spokenProductNames(names: string[], title: string): string[] {
  const tokens = names.map(nameTokens);
  const squashed = names.map((n) => n.replace(/\s+/g, ""));
  const titleWords = new Set(titleTokens(title));
  const category = new Set([...titleWords].filter((t) => squashed.filter((n) => n.includes(t)).length >= 2));
  const out: string[] = [];
  tokens.forEach((toks, i) => {
    const brand = toks[0] ?? "";
    const rest = toks.slice(1);
    const siblings = tokens.filter((o, j) => j !== i && o[0] === brand);
    let word: string | undefined;
    if (siblings.length > 0) {
      const others = new Set(siblings.flat());
      const distinct = rest.filter((t) => !others.has(t));
      // Nothing of its own (the plain original): call it by the product type in the title.
      word = distinct.find((t) => t.endsWith("형")) ?? distinct.at(-1) ?? [...rest].reverse().find((t) => category.has(t) || titleWords.has(t));
    } else {
      word = rest.find((t) => t.endsWith("형")) ?? [...rest].reverse().find((t) => category.has(t)) ?? rest.at(-1);
    }
    let spoken = word ? `${brand} ${word}` : brand;
    if (len(spoken) > MAX_NAME) spoken = brand;
    if (!spoken || out.includes(spoken)) spoken = [brand, ...rest].slice(0, 3).join(" ");
    let n = 2;
    const base = spoken;
    while (out.includes(spoken)) spoken = `${base} ${n++}`;
    out.push(spoken);
  });
  return out;
}

// --- Assembly ---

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

/** "~분께 맞습니다." → "~분"; null when the guide's bestFor does not end in a person. */
function whoFrom(bestFor: string | undefined): string | null {
  if (!bestFor) return null;
  const core = bestFor
    .trim()
    .replace(/[.!。]+$/, "")
    .replace(/\s*(께|에게|한테)(는)?\s*(잘\s*|딱\s*)?(맞습니다|맞아요|추천합니다|추천해요|좋습니다|좋아요|어울립니다|어울려요|알맞습니다)$/, "")
    .trim();
  return /분$/.test(core) ? core : null;
}

/** The part of the title before "고르는 법", ":" or "비교", e.g. "손이 편한 위생장갑". */
function topicOf(title: string): string {
  return title.split(/\s*(?:고르는|고르기|추천|비교|:|·)/)[0]!.trim() || title;
}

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
  const spoken = (text: string | undefined) => {
    // "10종 x 10p" is read aloud as "엑스": skip size formulas.
    if (!text || META.test(text) || /\d\S*\s*[xX×*]\s*\d/.test(text)) return null;
    const s = toHaeyo(text);
    return s && safe(s) ? s : null;
  };

  const names = spokenProductNames(
    products.map((p) => p.name),
    post.title,
  ).map((n) => (safe(n) ? n : ""));
  const criteria = post.criteria.filter((c) => safe(c.name)).map((c) => ({ name: c.name.trim(), line: spoken(c.description) }));
  const topic = clip(topicOf(post.title), 20);

  const productLine = (i: number, level: number): string => {
    const p = products[i]!;
    const name = sayableName(names[i] || topic);
    const who = whoFrom(p.bestFor);
    const whoSafe = who && safe(who) ? who : null;
    const pro = level === 0 ? (p.pros ?? []).map(spoken).find((x): x is string => x !== null) : undefined;
    const first = i === 0;
    const last = i === products.length - 1 && products.length > 1;
    let lead: string;
    if (whoSafe) {
      if (first) lead = `먼저 ${withJosa(name, "은/는")} ${whoSafe}께 잘 맞아요.`;
      else if (last) lead = `마지막으로 ${withJosa(name, "은/는")} ${whoSafe}께 추천해요.`;
      else {
        const frames = [
          `${withJosa(whoSafe, "이라면/라면")} ${withJosa(name, "이/가")} 좋아요.`,
          `${withJosa(name, "은/는")} ${whoSafe}께 어울려요.`,
          `${whoSafe}께는 ${withJosa(name, "을/를")} 권해요.`,
        ];
        lead = frames[(i - 1) % frames.length]!;
      }
    } else {
      const fallback = (p.pros ?? []).map(spoken).find((x): x is string => x !== null);
      if (first) lead = fallback ? `먼저 ${withJosa(name, "은/는")} ${fallback}` : `먼저 ${name}부터 볼게요.`;
      else if (last) lead = fallback ? `마지막으로 ${withJosa(name, "은/는")} ${fallback}` : `마지막으로 ${name}도 눈여겨보세요.`;
      else lead = fallback ? `${withJosa(name, "은/는")} ${fallback}` : `${name}도 눈여겨볼 만해요.`;
      return lead;
    }
    return pro ? `${lead} ${pro}` : lead;
  };

  const build = (level: number): VideoScript => {
    const cap = level >= 2 ? (level === 2 ? 45 : 30) : LIMITS.narration;
    const narr = (s: string) => clip(s, Math.min(cap, LIMITS.narration));
    const scenes: VideoScene[] = [];

    scenes.push({
      kind: "intro",
      narration: narr(`${topic} 고를 때 뭘 봐야 할지 헷갈리시죠? 쓰임새에 따라 맞는 게 달라요.`),
      caption: clip(topic, LIMITS.caption),
    });

    products.forEach((p, i) => {
      scenes.push({
        kind: "product",
        productId: p.productId,
        narration: narr(productLine(i, level)),
        caption: clip(names[i] || topic, LIMITS.caption),
      });
    });

    const withSummary = scenes.length < MAX_SCENES;
    const fillers = [
      ...criteria.filter((c) => c.line).map((c) => ({ narration: c.line!, caption: c.name })),
      { narration: "어디서 얼마나 자주 쓸지 먼저 정하면 필요한 기능이 분명해져요.", caption: "쓰임새부터 정하기" },
      { narration: "세척과 보관이 편한지도 함께 살펴보세요.", caption: "관리 방법 확인" },
      { narration: "받는 시점과 교환 조건도 미리 확인해 두면 좋아요.", caption: "배송과 교환 확인" },
    ];
    while (withSummary && scenes.length < MIN_SCENES - 1 && fillers.length > 0) {
      const f = fillers.shift()!;
      scenes.push({ kind: "compare", narration: narr(f.narration), caption: clip(f.caption, LIMITS.caption) });
    }

    if (withSummary) {
      const n = criteria.slice(0, 3).map((c) => c.name);
      const list =
        n.length >= 3 ? `${withJosa(n[0]!, "이랑/랑")} ${n[1]}, 그리고 ${n[2]}` : n.length === 2 ? `${withJosa(n[0]!, "이랑/랑")} ${n[1]}` : n[0];
      scenes.push(
        list
          ? { kind: "summary", narration: narr(`정리하면 ${list}부터 보시면 돼요.`), caption: clip(`${n.slice(0, 2).join("·")} 확인`, LIMITS.caption) }
          : { kind: "summary", narration: "정리하면 쓰임새부터 정하고 상세 페이지에서 사양을 확인해 보세요.", caption: "쓰임새부터 정하기" },
      );
    }

    return { hook: clip(`${topic}, 고르기 전에 이것만 보세요`, LIMITS.hook), scenes };
  };

  const budget = VIDEO_SCRIPT_MAX_SEC * NARRATION_CHARS_PER_SEC;
  const nonSpace = (s: VideoScript) => s.scenes.reduce((n, x) => n + len(x.narration.replace(/\s+/g, "")), 0);
  let script = build(0);
  for (let level = 1; level <= 3 && nonSpace(script) > budget; level++) script = build(level);
  return validateVideoScript(script, input);
}
