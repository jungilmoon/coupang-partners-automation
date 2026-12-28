// Second safety net behind the price-free schema: every number the LLM wrote must come from the DB input.
import type { GuideDraft } from "../draft-schema";
import { collectText, formatWon } from "../text";
import type { DraftInput } from "../types";
import { result, type CheckResult } from "./types";

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
/** "39,900원", "3.5만 원", "4만9천원", "3만8천8백원". "3만 원대" is read as 30,000 and must also be a DB price. */
const MONEY_RE = new RegExp(String.raw`((?:${NUM}\s*[만천백]?\s*)+)원`, "g");
const MONEY_PART_RE = new RegExp(String.raw`(${NUM})\s*([만천백]?)`, "g");
/** Amounts in Korean numerals ("삼만 원", "만원대") cannot be compared with the DB, so they always fail. */
const HANGUL_MONEY_RE = /(?<![가-힣\d])[일이삼사오육칠팔구십백천만]*[만천][일이삼사오육칠팔구십백천만]*\s*원/g;
const NUMBER_RE = new RegExp(NUM, "g");
/** Counter words that make a small number a count or rank ("3가지", "2위"), not a spec. */
const COUNTER_RE = /^\s*(가지|위|번째|선|개|종)/;

const UNIT: Record<string, number> = { "": 1, 백: 100, 천: 1_000, 만: 10_000 };
const toNumber = (s: string) => Number(s.replace(/,/g, ""));

function parseMoney(digits: string): number {
  let total = 0;
  for (const m of digits.matchAll(MONEY_PART_RE)) total += toNumber(m[1]!) * UNIT[m[2]!]!;
  return Math.round(total);
}

/** Money amounts in KRW, e.g. "39,900원" → 39900, "3.5만 원" → 35000, "4만9천원" → 49000. */
export function extractMoney(text: string): number[] {
  return [...text.matchAll(MONEY_RE)].map((m) => parseMoney(m[1]!));
}

/** Any amount of money, in digits or in Korean numerals ("구천구백 원"). For texts that may not carry a price at all. */
export const hasMoney = (text: string): boolean =>
  extractMoney(text).length > 0 || /[만천]\s*원/.test(text) || /[일이삼사오육칠팔구]*[십백천만][일이삼사오육칠팔구십백천만]*\s*원(?![단형통목두료산])/.test(text);

export function extractNumbers(text: string): number[] {
  return [...text.matchAll(NUMBER_RE)].map((m) => toNumber(m[0]));
}

export function checkNumbers(draft: GuideDraft, input: DraftInput): CheckResult {
  // productId values are structural, not prose; scan only LLM-written strings.
  const text = collectText(draft);
  const prices = new Set(input.products.map((p) => p.price));
  const issues: string[] = [];

  for (const m of text.matchAll(MONEY_RE)) {
    const amount = parseMoney(m[1]!);
    if (!prices.has(amount)) issues.push(`금액 ${formatWon(amount)}이 DB 가격과 맞지 않습니다.`);
  }
  const withoutMoney = text.replace(MONEY_RE, " ");
  for (const m of withoutMoney.matchAll(HANGUL_MONEY_RE)) {
    issues.push(`한글로 쓴 금액 "${m[0].trim()}"은 DB 가격과 대조할 수 없습니다.`);
  }

  const inputText = [
    input.topic.title,
    input.topic.keyword,
    input.notes ?? "",
    ...input.products.map((p) => p.name),
  ].join("\n");
  const allowed = new Set(extractNumbers(inputText));

  const unknown = new Set<number>();
  for (const m of withoutMoney.matchAll(NUMBER_RE)) {
    const n = toNumber(m[0]);
    if (allowed.has(n)) continue;
    const isCount = Number.isInteger(n) && n >= 1 && n <= input.products.length;
    if (isCount && COUNTER_RE.test(withoutMoney.slice(m.index + m[0].length))) continue;
    unknown.add(n);
  }
  for (const n of unknown) issues.push(`입력에 없는 숫자 ${n.toLocaleString("ko-KR")}이 들어 있습니다.`);

  return result("numbers", "숫자와 DB 값 일치", issues);
}
