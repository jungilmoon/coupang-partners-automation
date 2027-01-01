// Step 15: checked right before each automatic step (auto-approval, the next step of the video
// chain, auto-upload). When any daily cap is at 80% or more, the automatic step is skipped and the
// operator gets one Telegram note per KST day. Switches are not changed; manual buttons still work
// within each API's own cap. The next KST day starts fresh.
import { BUDGET_PAUSE_RATIO, automationPaused, budgetStatus, claimBudgetPauseNotice, type ContentDb } from "@repo/content";
import type { JobDeps } from "./types";

export async function automationBudgetPaused(deps: { db: ContentDb; now: () => Date; notify?: JobDeps["notify"] }): Promise<boolean> {
  const now = deps.now();
  const status = await budgetStatus(deps.db, { now });
  if (!automationPaused(status)) return false;
  if (deps.notify && (await claimBudgetPauseNotice(deps.db, { now }))) {
    const lines = status.filter((s) => s.ratio >= BUDGET_PAUSE_RATIO).map((s) => `- ${s.label} ${s.used}/${s.limit}`);
    await deps
      .notify("자동 처리를 오늘은 멈췄습니다", `하루 한도의 80%를 넘은 항목이 있어 자동 승인·영상 자동 생성·자동 업로드를 건너뜁니다(내일 0시에 다시 돕니다). 오늘 발행한 글의 영상은 저녁 7시부터 남은 한도로 마저 만듭니다.\n${lines.join("\n")}`)
      .catch(() => undefined);
  }
  return true;
}
