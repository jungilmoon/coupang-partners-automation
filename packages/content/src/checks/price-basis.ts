import { result, type CheckResult } from "./types";

export const PRICE_BASIS_MAX_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const kstDay = (d: Date) => new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Prices are shown with their basis date, so the date must be recent and every product still on sale. */
export function checkPriceBasis(
  {
    priceBasisDate,
    products,
    now,
  }: { priceBasisDate: string | null; products: { name: string; isAvailable?: boolean }[]; now: Date },
  maxAgeDays = PRICE_BASIS_MAX_AGE_DAYS,
): CheckResult {
  const issues: string[] = [];
  if (!priceBasisDate || !/^\d{4}-\d{2}-\d{2}$/.test(priceBasisDate)) {
    issues.push("가격 기준일이 없습니다.");
  } else {
    const ageDays = Math.round((Date.parse(kstDay(now)) - Date.parse(priceBasisDate)) / DAY_MS);
    if (ageDays > maxAgeDays) {
      issues.push(`가격 기준일 ${priceBasisDate}이 ${ageDays}일 지났습니다(최대 ${maxAgeDays}일). 가격을 다시 점검하세요.`);
    }
  }
  for (const p of products) {
    if (p.isAvailable === false) issues.push(`"${p.name}"이 품절 또는 판매 중지 상태입니다.`);
  }
  return result("price_basis", "가격 기준일", issues);
}
