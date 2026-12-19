// Step 15: today's usage against each daily cap the automatic steps lean on. At 80% the automatic
// steps (auto-approval, the video chain, auto-upload) pause until midnight KST.
import { BUDGET_PAUSE_RATIO, automationPaused, type BudgetLine } from "@repo/content";

export function BudgetPanel({ status }: { status: BudgetLine[] }) {
  const paused = automationPaused(status);
  return (
    <section className={`flex flex-col gap-2 rounded border p-3 text-sm ${paused ? "border-amber-400 bg-amber-50 dark:border-amber-700 dark:bg-amber-950" : "border-neutral-300 dark:border-neutral-700"}`}>
      <h2 className="font-semibold">
        예산·한도(오늘){paused && <span className="ml-2 text-amber-700 dark:text-amber-400">자동 처리 일시 중지됨</span>}
      </h2>
      <p className="text-xs text-neutral-500">
        하나라도 80%를 넘으면 자동 승인·영상 자동 생성·자동 업로드를 오늘은 건너뛰고 텔레그램으로 한 번 알립니다. 한국 시간 0시에 다시 돕니다. 손으로 누르는 버튼은 각 한도 안에서 그대로 됩니다.
      </p>
      <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
        {status.map((s) => (
          <li key={s.key} className={s.ratio >= BUDGET_PAUSE_RATIO ? "font-semibold text-amber-700 dark:text-amber-400" : ""}>
            {s.ratio >= BUDGET_PAUSE_RATIO ? "⚠ " : ""}
            {s.label}: {s.used}/{s.limit} ({Math.round(s.ratio * 100)}%)
          </li>
        ))}
      </ul>
    </section>
  );
}
