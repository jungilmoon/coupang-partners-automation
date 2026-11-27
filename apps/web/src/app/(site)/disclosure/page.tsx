import { DISCLOSURE_TEXT } from "@repo/content";
import type { Metadata } from "next";
import { StaticPage } from "@/components/static-page";
import { SITE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: "제휴 고지",
  description: `${SITE_NAME}의 쿠팡 파트너스 활동 안내`,
  alternates: { canonical: "/disclosure" },
};

export default function DisclosurePage() {
  return (
    <StaticPage title="제휴 고지">
      <p className="rounded border border-neutral-300 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-900">{DISCLOSURE_TEXT}</p>
      <p>
        {SITE_NAME}는 쿠팡 파트너스 활동에 참여하고 있습니다. 글에 있는 상품 링크를 통해 구매가 이루어지면, 구매자가 내는
        가격은 같고 {SITE_NAME}가 쿠팡으로부터 일정액의 수수료를 받습니다.
      </p>
      <h2>글을 쓰는 원칙</h2>
      <ul>
        <li>모든 글의 제목 바로 아래에 대가성 문구를 표시합니다.</li>
        <li>가격은 표시한 기준일의 값이며, 실제 가격은 구매 시점에 달라질 수 있습니다.</li>
        <li>가격과 스펙은 쿠팡에서 받은 상품 정보만 씁니다. 직접 써 본 상품만 사용 경험을 적습니다.</li>
        <li>링크는 독자가 직접 누를 때만 쿠팡으로 이동합니다. 자동 이동이나 팝업은 쓰지 않습니다.</li>
      </ul>
    </StaticPage>
  );
}
