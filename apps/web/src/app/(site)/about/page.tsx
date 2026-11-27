import type { Metadata } from "next";
import Link from "next/link";
import { StaticPage } from "@/components/static-page";
import { OPERATOR, SITE_DESCRIPTION, SITE_NAME, SITE_NAME_EN } from "@/lib/site";

export const metadata: Metadata = {
  title: "소개",
  description: `${SITE_NAME}(${SITE_NAME_EN}) 소개와 운영자 안내`,
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <StaticPage title={`${SITE_NAME} 소개`}>
      <p>
        {SITE_NAME}({SITE_NAME_EN})는 {SITE_DESCRIPTION}입니다. 상품을 고를 때 무엇을 봐야 하는지 기준을 먼저 정리하고,
        그 기준으로 상품을 비교합니다.
      </p>
      <h2>이렇게 만듭니다</h2>
      <ul>
        <li>가격과 상품 정보는 쿠팡에서 받은 값을 그대로 쓰고, 가격 옆에 기준일을 적습니다.</li>
        <li>초안은 AI의 도움을 받아 쓰고, 운영자가 모든 글을 직접 검수한 뒤 발행합니다.</li>
        <li>직접 써 본 상품만 사용 경험을 적습니다.</li>
      </ul>
      <h2>운영자</h2>
      <p>
        {OPERATOR.name} ·{" "}
        <a href={`mailto:${OPERATOR.email}`} className="underline">
          {OPERATOR.email}
        </a>
      </p>
      <p>
        제휴 활동에 대해서는 <Link href="/disclosure" className="underline">제휴 고지</Link>를 확인하세요.
      </p>
    </StaticPage>
  );
}
