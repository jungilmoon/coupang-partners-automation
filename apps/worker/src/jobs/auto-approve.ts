// Step 12d: the "초안 자동 승인" switch on the review queue page. When it is on, drafts that pass
// every check and were never approved by a person are approved through approveDraft (same daily
// publish limit and 10:00 KST slots). Runs after drafting and before every scheduled-publish run.
import { autoApproveDrafts } from "@repo/content";
import { getAutomation } from "@repo/db";
import type { JobDeps } from "./types";

const kst = (d: Date) => d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Number of drafts approved, or null when the switch is off. */
export async function runAutoApprove(deps: Pick<JobDeps, "db" | "now" | "notify">): Promise<number | null> {
  if (!(await getAutomation(deps.db)).draftAutoApprove) return null;
  const { approved } = await autoApproveDrafts(deps.db, { now: deps.now() });
  if (approved.length > 0 && deps.notify) {
    const lines = approved.map((a) => `- ${a.title} → ${kst(a.scheduledAt)} 발행 예약`);
    await deps.notify(`초안 ${approved.length}개를 자동 승인했습니다`, lines.join("\n")).catch(() => undefined);
  }
  return approved.length;
}
