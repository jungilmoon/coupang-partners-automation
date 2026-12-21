// Coupang Partners best-category ids (GET /products/bestcategories/{categoryId}) and the topic
// keyword made from a best-seller's product name (step 9-4). Pure data: safe for the web app.

export const COUPANG_BEST_CATEGORIES = Object.freeze([
  { id: 1001, name: "여성패션" },
  { id: 1002, name: "남성패션" },
  { id: 1010, name: "뷰티" },
  { id: 1011, name: "출산/유아동" },
  { id: 1012, name: "식품" },
  { id: 1013, name: "주방용품" },
  { id: 1014, name: "생활용품" },
  { id: 1015, name: "홈인테리어" },
  { id: 1016, name: "가전디지털" },
  { id: 1017, name: "스포츠/레저" },
  { id: 1018, name: "자동차용품" },
  { id: 1019, name: "도서/음반/DVD" },
  { id: 1020, name: "완구/취미" },
  { id: 1021, name: "문구/오피스" },
  { id: 1024, name: "헬스/건강식품" },
  { id: 1025, name: "국내여행" },
  { id: 1026, name: "해외여행" },
  { id: 1029, name: "반려동물용품" },
  { id: 1030, name: "유아동패션" },
] as const satisfies readonly { id: number; name: string }[]);

const IDS: ReadonlySet<number> = new Set(COUPANG_BEST_CATEGORIES.map((c) => c.id));

/** True for a listed id, as a number or its plain numeric string ("1013"). */
export function isCoupangBestCategoryId(id: unknown): boolean {
  let n: number;
  if (typeof id === "number") n = id;
  else if (typeof id === "string" && /^\d+$/.test(id)) n = Number(id);
  else return false;
  return Number.isInteger(n) && IDS.has(n);
}

const BRACKETS = /\([^)]*\)|\[[^\]]*\]|【[^】]*】|<[^>]*>/g;
const PROMO = new Set(["신제품", "정품", "특가", "무료배송", "당일발송", "1+1"]);
const MAX_TOKENS = 4;
const MAX_LENGTH = 30;

/**
 * "신제품 델리팬 글라스팟 유리 에어프라이어 DEL-DA5 4.5L" → "델리팬 글라스팟 유리 에어프라이어".
 * Drops bracketed parts, promo words and any token with a digit (models, sizes), then keeps the
 * first 4 tokens within 30 characters. Empty when nothing is left.
 */
export function shortenProductKeyword(name: string): string {
  const tokens = name
    .replace(BRACKETS, " ")
    .split(/\s+/)
    .filter((t) => t && !PROMO.has(t.toLowerCase()) && !/\d/.test(t));
  let out = "";
  for (const t of tokens.slice(0, MAX_TOKENS)) {
    const next = out ? `${out} ${t}` : t;
    if (next.length > MAX_LENGTH) break;
    out = next;
  }
  return out;
}

/**
 * 2026-12-21 (operator): topics favour cheap everyday idea products. Best sellers above this price
 * do not become topics, and product collection links only products at or below it (KRW).
 */
export const TOPIC_PRICE_MAX = 30_000;
