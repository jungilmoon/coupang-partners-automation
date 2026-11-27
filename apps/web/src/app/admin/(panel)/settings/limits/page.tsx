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
        쿠팡 호출 상한은 쿠팡 정책상 30을 넘길 수 없습니다. 워커가 이 값을 읽도록 연결하는 작업은 7단계에서 합니다(그 전에는
        환경변수 COUPANG_HOURLY_LIMIT이 적용됨).
      </p>
    </div>
  );
}
