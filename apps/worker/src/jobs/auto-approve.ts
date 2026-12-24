// Step 12d: the "초안 자동 승인" switch on the review queue page. When it is on, drafts that pass
// every check and were never approved by a person are approved through approveDraft (same daily
// publish limit and 10:00 KST slots). Runs after drafting and before every scheduled-publish run.
import { autoApproveDrafts } from "@repo/content";
import { getAutomation } from "@repo/db";
import { automationBudgetPaused } from "./budget-guard";
import type { JobDeps } from "./types";

const kst = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Number of drafts approved, or null when the switch is off (or paused near a daily cap, step 15). */
export async function runAutoApprove(deps: Pick<JobDeps, "db" | "now" | "notify">): Promise<number | null> {
  if (!(await getAutomation(deps.db)).draftAutoApprove) return null;
  if (await automationBudgetPaused(deps)) return null;
  const { approved, skipped } = await autoApproveDrafts(deps.db, { now: deps.now() });
  if (approved.length > 0 && deps.notify) {
    const lines = approved.flatMap((a) => [
      `- ${a.title} → ${kst(a.scheduledAt)} 발행 예약`,
      ...(a.replaced ?? []).map((r) => `  · 금지어 "${r.from}" → "${r.to}": ${r.sentence}`),
    ]);
    await deps.notify(`초안 ${approved.length}개를 자동 승인했습니다`, lines.join("\n")).catch(() => undefined);
  }
  // Step 15: a draft newly held by the 1-in-5 sample waits in the review queue for a person.
  const sampled = skipped.filter((s) => s.reason.startsWith("샘플 검수("));
  if (sampled.length > 0 && deps.notify) {
    await deps.notify(`샘플 검수: 초안 ${sampled.length}개`, "자동 승인 5개 중 1개는 사람이 확인합니다. 검수 큐(/admin/drafts)에서 \"샘플 검수\" 표시된 글을 보고 승인해 주세요.").catch(() => undefined);
  }
  return approved.length;
}
