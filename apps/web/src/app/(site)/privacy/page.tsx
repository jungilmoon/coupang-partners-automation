import type { Metadata } from "next";
import { StaticPage } from "@/components/static-page";
import { OPERATOR, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: "개인정보처리방침",
  description: `${SITE_NAME} 개인정보처리방침`,
  alternates: { canonical: "/privacy" },
};

// Matches what the code actually does: clicks store no IP or user agent (see packages/db clicks).
export default function PrivacyPage() {
  return (
    <StaticPage title="개인정보처리방침">
      <p>{SITE_NAME}(이하 &quot;사이트&quot;)는 방문자의 개인정보를 최소한으로만 다룹니다.</p>
      <h2>1. 수집하는 정보</h2>
      <ul>
        <li>회원가입, 로그인, 댓글 기능이 없어 이름·연락처 같은 개인정보를 수집하지 않습니다.</li>
        <li>
          상품 링크를 누르면 링크 번호, 클릭한 글, 들어온 페이지 주소(검색어 등 쿼리는 제외), 시각만 기록합니다. IP 주소와
          브라우저 정보는 저장하지 않습니다.
        </li>
        <li>이메일로 문의하시면 답변을 위해 보내신 이메일 주소와 내용을 보관합니다.</li>
      </ul>
      <h2>2. 이용 목적</h2>
      <ul>
        <li>클릭 기록은 어떤 글이 독자에게 도움이 됐는지 집계하는 데에만 씁니다.</li>
        <li>문의 내용은 답변에만 씁니다.</li>
      </ul>
      <h2>3. 보관 기간과 파기</h2>
      <ul>
        <li>문의 이메일은 답변을 마친 뒤 1년이 지나면 삭제합니다.</li>
        <li>클릭 기록에는 개인을 알아볼 수 있는 정보가 없으며, 통계 목적으로 보관합니다.</li>
      </ul>
      <h2>4. 제3자 제공</h2>
      <p>
        상품 링크를 누르면 쿠팡으로 이동하며, 이후의 정보 처리는 쿠팡의 개인정보처리방침을 따릅니다. 사이트는 방문자 정보를
        제3자에게 제공하지 않습니다.
      </p>
      <h2>5. 개인정보 보호책임자</h2>
      <p>
        {OPERATOR.name} ·{" "}
        <a href={`mailto:${OPERATOR.email}`} className="underline">
          {OPERATOR.email}
        </a>
      </p>
      <p className="text-neutral-500">시행일: 2026년 11월 27일</p>
    </StaticPage>
  );
}
