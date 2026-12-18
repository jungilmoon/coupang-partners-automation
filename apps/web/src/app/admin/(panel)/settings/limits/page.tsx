import { SETTINGS_LIMITS, getSettings } from "@repo/db";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { LimitsForm } from "./limits-form";

export const metadata = { title: "한도" };

export default async function LimitsPage() {
  await requireAdmin("operator");
  const settings = await getSettings(getDb());
  return (
    <div className="flex max-w-lg flex-col gap-4">
      <h1 className="text-xl font-semibold">한도</h1>
      <LimitsForm settings={settings} limits={SETTINGS_LIMITS} />
      <p className="text-xs text-neutral-500">
        주제 자동 승인을 켜면 매일 08:00 주제 추천 뒤, 카테고리가 있고 점수가 기준 이상인 대기 주제를 점수 순으로 하루 최대 개수만큼
        승인합니다. 이어서 08:30 상품 수집과 09:00 초안 작성이 자동으로 진행되고, 초안 승인(발행 전 검수)은 검수 큐의 &ldquo;초안 자동 승인&rdquo;이 꺼져 있으면 직접 합니다.
        승인한 주제마다 AI 초안 비용과 쿠팡 호출 2회가 듭니다.
      </p>
      <p className="text-xs text-neutral-500">
        쿠팡 호출 상한은 쿠팡 정책상 30을 넘길 수 없습니다. 워커가 이 값을 읽도록 연결하는 작업은 7단계에서 합니다(그 전에는
        환경변수 COUPANG_HOURLY_LIMIT이 적용됨).
      </p>
    </div>
  );
}
