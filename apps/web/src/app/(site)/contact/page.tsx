import type { Metadata } from "next";
import { StaticPage } from "@/components/static-page";
import { OPERATOR, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: "문의",
  description: `${SITE_NAME} 문의 안내`,
  alternates: { canonical: "/contact" },
};

export default function ContactPage() {
  return (
    <StaticPage title="문의">
      <p>글 내용의 오류, 가격 정보 수정 요청, 제휴 문의는 아래 이메일로 보내 주세요.</p>
      <p>
        <a href={`mailto:${OPERATOR.email}`} className="underline">
          {OPERATOR.email}
        </a>{" "}
        ({OPERATOR.name})
      </p>
      <p className="text-neutral-500">상품 주문, 배송, 환불은 쿠팡 고객센터로 문의하세요. {SITE_NAME}는 상품을 직접 판매하지 않습니다.</p>
    </StaticPage>
  );
}
