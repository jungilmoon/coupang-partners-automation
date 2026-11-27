// Reader-site constants. The operator contact is shown on /about, /privacy and /contact by request.
export const SITE_NAME = "캐시픽";
export const SITE_NAME_EN = "CashPick";
export const SITE_DESCRIPTION = "고르는 기준과 비교표로 정리한 구매 가이드";

export const OPERATOR = {
  name: "문정일",
  email: "muniis1510@gmail.com",
} as const;

/** Absolute origin for canonical URLs, sitemap and RSS. Set NEXT_PUBLIC_SITE_URL when a domain exists. */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  return new URL(raw).origin;
}

export const NAV = [
  { href: "/deals", label: "오늘의 특가" },
  { href: "/guide", label: "구매 가이드" },
  { href: "/review", label: "리뷰" },
  { href: "/search", label: "검색" },
] as const;

export const FOOTER_LINKS = [
  { href: "/about", label: "소개" },
  { href: "/disclosure", label: "제휴 고지" },
  { href: "/privacy", label: "개인정보처리방침" },
  { href: "/contact", label: "문의" },
] as const;

export function kstDateLabel(d: Date): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "long" }).format(d);
}
