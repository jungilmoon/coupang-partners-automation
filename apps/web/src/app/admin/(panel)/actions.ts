"use server";
// Every action starts with requireAdmin(): a Server Action is a public endpoint.

import {
  ApprovalBlockedError,
  DraftValidationError,
  ReviewError,
  approveDraft,
  changePostStatus,
  createPromptVersion,
  createTopic,
  setTopicStatus,
  setTriedByMe,
  updateDraft,
  type CheckResult,
} from "@repo/content";
import { POST_STATUSES, POST_TYPES, SettingsValidationError, TOPIC_STATUSES, updateSettings, type PostStatus } from "@repo/db";
import { refresh, updateTag } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { PUBLIC_TAG } from "@/lib/public-data";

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
