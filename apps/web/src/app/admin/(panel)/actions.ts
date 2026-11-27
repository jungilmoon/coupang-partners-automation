"use server";
// Every action starts with requireAdmin(): a Server Action is a public endpoint.

import {
  ApprovalBlockedError,
  DraftValidationError,
  ReviewError,
  approveDraft,
  changePostStatus,
  reschedulePost,
  rescoreTopics,
  createPromptVersion,
  createTopic,
  setTopicStatus,
  setTriedByMe,
  updateDraft,
  type CheckResult,
} from "@repo/content";
import { POST_STATUSES, POST_TYPES, SettingsValidationError, TOPIC_STATUSES, updateSettings, type PostStatus } from "@repo/db";
import { refresh, updateTag } from "next/cache";
import { JOB_NAMES, type JobName } from "@repo/jobs";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { PUBLIC_TAG } from "@/lib/cache-tags";
import { enqueue } from "@/lib/queue";

export type ActionResult = { ok?: boolean; error?: string; checks?: CheckResult[]; message?: string };

const toInt = (v: FormDataEntryValue | null) => Number.parseInt(String(v ?? ""), 10);

// --- Topics ---

export async function setTopicStatusAction(topicId: number, status: string): Promise<void> {
  await requireAdmin();
  if (!(TOPIC_STATUSES as readonly string[]).includes(status)) throw new Error("invalid status");
  await setTopicStatus(getDb(), topicId, status as (typeof TOPIC_STATUSES)[number]);
  refresh();
}

export async function createTopicAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const title = String(formData.get("title") ?? "").trim();
  const keyword = String(formData.get("keyword") ?? "").trim();
  const categoryId = toInt(formData.get("categoryId"));
  if (!title || !keyword || !Number.isInteger(categoryId)) return { error: "제목, 키워드, 카테고리를 모두 입력하세요." };
  await createTopic(getDb(), { title, keyword, categoryId });
  refresh();
  return { ok: true, message: "주제를 추가했습니다." };
}

// --- Products ---

export async function setTriedByMeAction(productId: number, value: boolean): Promise<void> {
  await requireAdmin();
  await setTriedByMe(getDb(), productId, value);
  refresh();
}

// --- Drafts ---

export async function saveDraftAction(postId: number, _prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  let draft: unknown;
  try {
    draft = JSON.parse(String(formData.get("draft") ?? ""));
  } catch {
    return { error: "본문 데이터를 읽지 못했습니다." };
  }
  const notes = String(formData.get("editorNotes") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim();
  try {
    const view = await updateDraft(getDb(), postId, { draft, editorNotes: notes || null, ...(slug ? { slug } : {}) });
    updateTag(PUBLIC_TAG);
    refresh();
    return { ok: true, checks: view.checks, message: "저장했습니다. 자동 점검을 다시 실행했습니다." };
  } catch (e) {
    if (e instanceof DraftValidationError) return { error: `형식 오류: ${e.issues.join(", ")}` };
    if (e instanceof ReviewError) return { error: e.message };
    throw e;
  }
}

export async function approveDraftAction(postId: number): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    // Checks are recomputed on the server; a client-side unlock cannot bypass them.
    const { scheduledAt } = await approveDraft(getDb(), postId, { reviewer: admin.email });
    updateTag(PUBLIC_TAG);
    refresh();
    return { ok: true, message: `승인했습니다. ${formatKst(scheduledAt)}에 발행 예약됐습니다.` };
  } catch (e) {
    if (e instanceof ApprovalBlockedError) return { error: "자동 점검을 통과하지 못해 승인할 수 없습니다.", checks: e.checks };
    if (e instanceof ReviewError) return { error: e.message };
    throw e;
  }
}

export async function changePostStatusAction(postId: number, to: string): Promise<ActionResult> {
  await requireAdmin();
  if (!(POST_STATUSES as readonly string[]).includes(to)) return { error: "알 수 없는 상태입니다." };
  try {
    await changePostStatus(getDb(), postId, to as PostStatus);
    // Unpublishing must take the post off the reader site right away.
    updateTag(PUBLIC_TAG);
    refresh();
    return { ok: true };
  } catch (e) {
    if (e instanceof ReviewError) return { error: e.message };
    throw e;
  }
}

// --- Settings (operator only) ---

export async function saveLimitsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  try {
    await updateSettings(getDb(), {
      dailyPublishLimit: toInt(formData.get("dailyPublishLimit")),
      coupangHourlyLimit: toInt(formData.get("coupangHourlyLimit")),
      llmMonthlyBudgetKrw: toInt(formData.get("llmMonthlyBudgetKrw")),
    });
  } catch (e) {
    if (e instanceof SettingsValidationError) return { error: e.message };
    throw e;
  }
  refresh();
  return { ok: true, message: "저장했습니다." };
}

export async function createPromptVersionAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  const postType = String(formData.get("postType") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!(POST_TYPES as readonly string[]).includes(postType)) return { error: "글 유형이 올바르지 않습니다." };
  if (body.length < 20) return { error: "프롬프트가 너무 짧습니다." };
  const { version } = await createPromptVersion(getDb(), postType as (typeof POST_TYPES)[number], body);
  refresh();
  return { ok: true, message: `v${version}을 저장하고 활성화했습니다.` };
}

function formatKst(d: Date): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(d);
}

// --- Jobs (the worker does the actual Coupang / LLM work) ---

export async function runJobAction(name: string): Promise<ActionResult> {
  await requireAdmin("operator");
  if (!(JOB_NAMES as readonly string[]).includes(name)) return { error: "알 수 없는 작업입니다." };
  try {
    await enqueue(name as JobName, {});
  } catch {
    return { error: "작업 큐(Redis)에 연결하지 못했습니다. Docker와 워커가 켜져 있는지 확인하세요." };
  }
  return { ok: true, message: "작업을 큐에 넣었습니다. 워커가 곧 실행합니다." };
}

export async function collectTopicAction(topicId: number): Promise<ActionResult> {
  await requireAdmin();
  try {
    await enqueue("collect-products", { topicId });
  } catch {
    return { error: "작업 큐(Redis)에 연결하지 못했습니다." };
  }
  return { ok: true, message: "상품 수집을 요청했습니다." };
}

export async function regenerateDraftAction(postId: number): Promise<ActionResult> {
  await requireAdmin();
  try {
    await enqueue("generate-drafts", { postId });
  } catch {
    return { error: "작업 큐(Redis)에 연결하지 못했습니다." };
  }
  return { ok: true, message: "재생성을 요청했습니다. 잠시 후 새로 고침하세요." };
}

export async function rescheduleAction(postId: number, _prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  // <input type="datetime-local"> gives local KST wall time without an offset.
  const raw = String(formData.get("at") ?? "");
  const at = new Date(`${raw}:00+09:00`);
  if (!raw || Number.isNaN(at.getTime())) return { error: "예약 시각을 입력하세요." };
  try {
    await reschedulePost(getDb(), postId, at, { now: new Date() });
  } catch (e) {
    if (e instanceof ReviewError) return { error: e.message };
    throw e;
  }
  refresh();
  return { ok: true, message: "예약 시각을 바꿨습니다." };
}

export async function rescoreTopicsAction(): Promise<ActionResult> {
  await requireAdmin();
  const { updated } = await rescoreTopics(getDb(), { now: new Date() });
  refresh();
  return { ok: true, message: `대기 주제 ${updated}개의 점수를 다시 계산했습니다.` };
}
