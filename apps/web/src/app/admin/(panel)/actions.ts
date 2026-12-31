"use server";
// Every action starts with requireAdmin(): a Server Action is a public endpoint.

import {
  ApprovalBlockedError,
  DraftValidationError,
  ManualInputError,
  ManualStatsError,
  recordManualStats,
  ReferenceInputError,
  addManualProduct,
  listVideoCandidatePosts,
  isScriptRewritable,
  isNewVideoStyle,
  setVideoStyle,
  VideoStateError,
  VIDEO_STYLE_LABELS,
  type VideoStyle,
  getVideoForVoice,
  getVideoForRender,
  renderBlockReason,
  setProductVideoImageOptOut,
  buildInstagramCaption,
  buildNaverClipText,
  buildThreadsText,
  buildTiktokCaption,
  deleteManualPost,
  isManualPostUrl,
  recordManualPost,
  buildYoutubeText,
  createSocialPost,
  deleteSocialAccount,
  getSocialAccount,
  socialTokenKeyFromEnv,
  getAdminVideo,
  hasActiveSocialPost,
  hasPublishedSocialPost,
  getSocialPostForUpload,
  updateSocialPost,
  listSocialAccounts,
  ttsUsage,
  TTS_DAILY_CALL_LIMIT,
  TTS_MONTHLY_CALL_LIMIT,
  addManualReference,
  getReference,
  resetReferenceForRetry,
  createCategory,
  createManualPost,
  setCategoryCoupangId,
  recheckManualPrice,
  ReviewError,
  approveDraft,
  changePostStatus,
  reschedulePost,
  rescoreTopics,
  createPromptVersion,
  createTopic,
  setTopicStatus,
  TopicKeywordInputError,
  addTopicKeyword,
  deleteTopicKeyword,
  setLibraryClipEnabled,
  setTopicKeywordEnabled,
  setTriedByMe,
  updateDraft,
  type CheckResult,
  recordDraftDecision,
  recordVideoDecision,
  recordVideoDecisionForPost,
} from "@repo/content";
import { POST_STATUSES, POST_TYPES, SettingsValidationError, TOPIC_STATUSES, setAllAutoUpload, setAutomation, setVideoStyleSetting, updateSettings, type PostStatus } from "@repo/db";
import { refresh, updateTag } from "next/cache";
import { JOB_NAMES, type JobName } from "@repo/jobs";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";
import { revokeGoogleToken } from "@/lib/youtube-oauth";
import { PUBLIC_TAG } from "@/lib/cache-tags";
import { enqueue, enqueueReference, enqueueVideo } from "@/lib/queue";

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

// --- Topic keywords (2026-12-21: the lists the 08:00 topic job suggests from) ---

export async function addTopicKeywordAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  const list = String(formData.get("list") ?? "");
  const evergreen = list === "evergreen";
  const month = evergreen ? null : toInt(list);
  const categoryId = toInt(formData.get("categoryId"));
  if (!Number.isInteger(categoryId)) return { error: "카테고리를 고르세요." };
  try {
    await addTopicKeyword(getDb(), { kind: evergreen ? "evergreen" : "season", month, keyword: String(formData.get("keyword") ?? ""), categoryId });
  } catch (e) {
    if (e instanceof TopicKeywordInputError) return { error: e.message };
    throw e;
  }
  refresh();
  return { ok: true, message: "키워드를 추가했습니다. 다음 08:00 주제 추천부터 씁니다." };
}

export async function setTopicKeywordEnabledAction(id: number, enabled: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setTopicKeywordEnabled(getDb(), id, enabled);
  refresh();
  return { ok: true };
}

export async function setLibraryClipEnabledAction(id: number, enabled: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setLibraryClipEnabled(getDb(), id, enabled);
  refresh();
  return { ok: true };
}

export async function deleteTopicKeywordAction(id: number): Promise<ActionResult> {
  await requireAdmin("operator");
  await deleteTopicKeyword(getDb(), id);
  refresh();
  return { ok: true };
}

// --- Products ---

export async function setTriedByMeAction(productId: number, value: boolean): Promise<void> {
  await requireAdmin();
  await setTriedByMe(getDb(), productId, value);
  refresh();
}

// --- Manual products (step 9-2: before Coupang API approval, typed in by an admin) ---

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();
/** "12,900원" → 12900. Anything else that is not a whole number stays NaN and fails validation. */
const toWon = (v: string) => Number(v.replace(/[,\s원]/g, ""));

function manualError(e: unknown): ActionResult {
  if (e instanceof ManualInputError) return { error: e.message };
  throw e;
}

export async function createCategoryAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  try {
    await createCategory(getDb(), {
      name: text(formData, "name"),
      slug: text(formData, "slug").toLowerCase(),
      coupangCategoryId: toCoupangId(text(formData, "coupangCategoryId")),
    });
  } catch (e) {
    return manualError(e);
  }
  updateTag(PUBLIC_TAG);
  refresh();
  return { ok: true, message: "카테고리를 추가했습니다." };
}

/** "" → null (no link); anything else must be a number, validated against the table in @repo/content. */
const toCoupangId = (v: string) => (v === "" ? null : Number(v));

export async function setCategoryCoupangIdAction(categoryId: number, _prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  try {
    await setCategoryCoupangId(getDb(), { categoryId, coupangCategoryId: toCoupangId(text(formData, "coupangCategoryId")) });
  } catch (e) {
    return manualError(e);
  }
  refresh();
  return { ok: true, message: "저장했습니다." };
}

export async function addManualProductAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  let result;
  try {
    result = await addManualProduct(getDb(), {
      categoryId: toInt(formData.get("categoryId")),
      productUrl: text(formData, "productUrl"),
      partnersUrl: text(formData, "partnersUrl"),
      name: text(formData, "name"),
      price: toWon(text(formData, "price")),
      isRocket: formData.get("isRocket") === "on",
      now: new Date(),
    });
  } catch (e) {
    return manualError(e);
  }
  updateTag(PUBLIC_TAG);
  refresh();
  return { ok: true, message: result.created ? "상품을 등록했습니다." : "이미 있던 상품이라 내용과 가격을 갱신했습니다." };
}

export async function recheckPriceAction(productId: number, _prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  let flaggedPosts;
  try {
    ({ flaggedPosts } = await recheckManualPrice(getDb(), {
      productId,
      price: toWon(text(formData, "price")),
      isAvailable: formData.get("soldOut") !== "on",
      now: new Date(),
    }));
  } catch (e) {
    return manualError(e);
  }
  updateTag(PUBLIC_TAG);
  refresh();
  return {
    ok: true,
    message: flaggedPosts > 0 ? `확인했습니다. 가격이 크게 바뀌어 글 ${flaggedPosts}편을 "업데이트 필요"로 돌렸습니다.` : "가격과 기준일을 갱신했습니다.",
  };
}

export async function createManualPostAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const topicRaw = text(formData, "topicId");
  let postId;
  try {
    ({ postId } = await createManualPost(getDb(), {
      title: text(formData, "title"),
      categoryId: toInt(formData.get("categoryId")),
      productIds: formData.getAll("productIds").map((v) => toInt(v)),
      topicId: topicRaw ? toInt(topicRaw) : undefined,
      now: new Date(),
    }));
  } catch (e) {
    return manualError(e);
  }
  refresh();
  try {
    await enqueue("generate-drafts", { postId });
  } catch {
    return { ok: true, message: "글을 만들었습니다. 작업 큐에 연결하지 못해, 초안은 매일 09:00 작업이 씁니다." };
  }
  return { ok: true, message: "글을 만들고 초안 작성을 요청했습니다. 1~2분 뒤 검수 큐에서 확인하세요." };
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
      topicAutoApproveDaily: toInt(formData.get("topicAutoApproveDaily")),
      topicAutoApproveMinScorePct: toInt(formData.get("topicAutoApproveMinScorePct")),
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
  // Step 15: asking for a new draft is a human "fail" next to the current checks.
  await recordDraftDecision(getDb(), { postId, human: "fail", now: new Date() });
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

// --- References (step 10): the worker calls YouTube and Gemini; these only queue jobs. ---

const QUEUE_ERROR = "작업 큐(Redis)에 연결하지 못했습니다. 워커가 켜져 있는지 확인하세요.";

export async function searchReferencesAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  const keyword = String(formData.get("keyword") ?? "").trim();
  if (keyword.length < 1 || keyword.length > 50) return { error: "키워드를 1~50자로 입력하세요." };
  try {
    await enqueueReference("reference-search", { keyword });
  } catch {
    return { error: QUEUE_ERROR };
  }
  return { ok: true, message: `"${keyword}" 검색과 분석을 시작했습니다. 1~3분 뒤 새로고침하세요.` };
}

export async function addReferenceUrlAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  let result;
  try {
    result = await addManualReference(getDb(), { url: String(formData.get("url") ?? "") });
  } catch (e) {
    if (e instanceof ReferenceInputError) return { error: e.message };
    throw e;
  }
  if (!result.created) {
    refresh();
    return { ok: true, message: "이미 등록된 영상입니다. 목록에서 확인하세요." };
  }
  try {
    await enqueueReference("reference-analyze", { referenceId: result.id });
  } catch {
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "영상을 등록하고 분석을 시작했습니다. 1분쯤 뒤 새로고침하세요." };
}

export async function retryReferenceAction(referenceId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const row = await getReference(db, referenceId);
  if (!row) return { error: "레퍼런스를 찾을 수 없습니다." };
  if (row.status === "pending") return { error: "이미 분석을 기다리는 중입니다." };
  await resetReferenceForRetry(db, referenceId);
  try {
    await enqueueReference("reference-analyze", { referenceId });
  } catch {
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "다시 분석을 요청했습니다." };
}

// --- Videos (step 11-1): the worker writes the script with the LLM; this only queues the job. ---

export async function generateVideoScriptAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin("operator");
  const postId = toInt(formData.get("postId"));
  if (!Number.isInteger(postId)) return { error: "발행 글을 고르세요." };
  const style = formData.get("style");
  if (!isNewVideoStyle(style)) return { error: "영상 방식을 고르세요." };
  const post = (await listVideoCandidatePosts(getDb())).find((p) => p.id === postId);
  if (!post) return { error: "발행된 글만 영상 대본을 만들 수 있습니다." };
  if (post.videoStatus !== null && !isScriptRewritable(post.videoStatus)) {
    return { error: "렌더링 중이거나 배포된 영상은 대본을 다시 만들 수 없습니다." };
  }
  try {
    await enqueueVideo("generate-video-script", { postId, style });
  } catch {
    return { error: QUEUE_ERROR };
  }
  // Step 15: rewriting the script after QA is a human "fail" next to the QA verdict.
  await recordVideoDecisionForPost(getDb(), { postId, human: "fail", now: new Date() });
  return { ok: true, message: `"${post.title}" 영상 대본 생성을 요청했습니다. 1분쯤 뒤 새로고침하세요.` };
}

/** Step 11-2: narration with Google TTS (free tier). The worker calls Google and uploads to R2. */
export async function generateVideoVoiceAction(videoId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const video = await getVideoForVoice(db, videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  if (video.status !== "script") return { error: "대본 단계의 영상만 음성을 새로 만들 수 있습니다." };
  if (!video.script) return { error: "대본부터 만드세요." };
  const used = await ttsUsage(db, new Date());
  const need = video.script.scenes.length;
  if (used.today + need > TTS_DAILY_CALL_LIMIT) return { error: "오늘 음성 생성 한도를 다 썼습니다. 내일(KST) 다시 만드세요." };
  if (used.month + need > TTS_MONTHLY_CALL_LIMIT) return { error: "이번 달 음성 생성 한도를 다 썼습니다." };
  try {
    await enqueueVideo("generate-video-voice", { videoId });
  } catch {
    return { error: QUEUE_ERROR };
  }
  return { ok: true, message: "음성 생성을 요청했습니다. 30초쯤 뒤 새로고침하세요." };
}

/** Step 11-3b: render on GitHub Actions. The worker uploads the inputs to R2 and starts the run. */
export async function renderVideoAction(videoId: number, freshImages = false): Promise<ActionResult> {
  await requireAdmin("operator");
  const video = await getVideoForRender(getDb(), videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  const reason = renderBlockReason(video, new Date());
  if (reason) return { error: reason };
  try {
    await enqueueVideo("render-video", { videoId, freshImages: freshImages === true });
  } catch {
    return { error: QUEUE_ERROR };
  }
  // Step 15: re-rendering after QA is a human "fail" (no QA report yet: nothing recorded).
  await recordVideoDecision(getDb(), { videoId, human: "fail", now: new Date() });
  refresh();
  return { ok: true, message: "렌더링을 요청했습니다. GitHub Actions에서 5분쯤 걸립니다. 끝나면 이 화면에서 영상을 볼 수 있습니다." };
}

/** Step 11-3d: blind request from a seller or Coupang — stop (or resume) a product's image in videos. */
export async function setProductVideoImageAction(productId: number, optOut: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  if (!(await setProductVideoImageOptOut(getDb(), { productId, optOut }))) return { error: "상품을 찾을 수 없습니다." };
  refresh();
  return {
    ok: true,
    message: optOut ? "이 상품은 영상에 이미지 없이 아이콘으로 나옵니다. 다시 렌더링하면 반영됩니다." : "이 상품 이미지를 영상에 다시 씁니다. 다시 렌더링하면 반영됩니다.",
  };
}

/** Step 12: run the QA checks again on a rendered video (Whisper + vision on the Workers AI free tier). */
export async function runVideoQaAction(videoId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const video = await getVideoForRender(getDb(), videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  if (video.status !== "in_review" || !video.videoKey) return { error: "렌더링이 끝난(검수 대기) 영상만 QA할 수 있습니다." };
  try {
    await enqueueVideo("qa-video", { videoId });
  } catch {
    return { error: QUEUE_ERROR };
  }
  return { ok: true, message: "QA 검사를 요청했습니다. 1분쯤 뒤 새로고침하세요." };
}

/** Step 12d: the review-queue switch. On: the worker approves passing drafts (approveDraft) within 30 minutes. */
export async function setDraftAutoApproveAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setAutomation(getDb(), { draftAutoApprove: on });
  refresh();
  return {
    ok: true,
    message: on
      ? "초안 자동 승인을 켰습니다. 점검을 모두 통과한 초안은 30분 안에 승인되어 발행이 예약됩니다."
      : "초안 자동 승인을 껐습니다. 이제 사람이 승인합니다.",
  };
}

/** Step 12d: the video switch. On: publishing a post makes its video (script → voice → render → QA). */
export async function setVideoAutoCreateAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setAutomation(getDb(), { videoAutoCreate: on });
  refresh();
  return {
    ok: true,
    message: on
      ? "영상 자동 생성을 켰습니다. 글이 발행되면 대본, 음성, 렌더링, QA가 이어서 실행됩니다."
      : "영상 자동 생성을 껐습니다. 이제 단계마다 직접 누릅니다.",
  };
}

/** Ad-style videos: the look every new video is made with (kept until it is changed again). */
export async function setDefaultVideoStyleAction(style: VideoStyle): Promise<ActionResult> {
  await requireAdmin("operator");
  if (!isNewVideoStyle(style)) return { error: "알 수 없는 영상 방식입니다." };
  await setVideoStyleSetting(getDb(), style);
  refresh();
  return { ok: true, message: `앞으로 만드는 영상은 "${VIDEO_STYLE_LABELS[style]}"입니다.` };
}

/** The same for one video; the next render uses it. */
export async function setVideoStyleAction(videoId: number, style: VideoStyle): Promise<ActionResult> {
  await requireAdmin("operator");
  if (!isNewVideoStyle(style)) return { error: "알 수 없는 영상 방식입니다." };
  try {
    await setVideoStyle(getDb(), { videoId, style, now: new Date() });
  } catch (e) {
    if (e instanceof VideoStateError) return { error: e.message };
    throw e;
  }
  refresh();
  return { ok: true, message: "바꿨습니다. 다시 렌더링하면 이 방식으로 만듭니다." };
}

/** Step 13: disconnect a social channel (its encrypted token is deleted). */
export async function disconnectSocialAction(platform: "youtube" | "instagram" | "threads"): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  // Also revoke the token at Google, so a deleted row leaves no working credential behind.
  let revoked = true;
  if (platform === "youtube") {
    try {
      const key = socialTokenKeyFromEnv(process.env);
      const account = key ? await getSocialAccount(db, "youtube", key) : null;
      if (account) revoked = await revokeGoogleToken(account.token);
    } catch {
      revoked = false;
    }
  }
  await deleteSocialAccount(db, platform);
  refresh();
  return {
    ok: true,
    message: revoked ? "연결을 끊었습니다." : "연결을 끊었습니다. Google 쪽 권한은 Google 계정의 '타사 앱 연결'에서 직접 지워 주세요.",
  };
}

/** Step 13-1: upload a finished video to the connected YouTube channel (private = test mode). */
export async function uploadYoutubeAction(videoId: number, visibility: "private" | "public"): Promise<ActionResult> {
  await requireAdmin("operator");
  if (visibility !== "private" && visibility !== "public") return { error: "공개 범위가 올바르지 않습니다." };
  const db = getDb();
  const video = await getAdminVideo(db, videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  if (!video.videoKey || (video.status !== "in_review" && video.status !== "distributed")) return { error: "렌더링이 끝난 영상만 올릴 수 있습니다." };
  if (!video.script) return { error: "대본이 없습니다." };
  if (!(await listSocialAccounts(db)).some((a) => a.platform === "youtube")) return { error: "채널 연결에서 유튜브를 먼저 연결하세요." };
  if (await hasActiveSocialPost(db, videoId, "youtube")) return { error: "이미 올리는 중입니다. 잠시 뒤 새로고침하세요." };
  // Already up (private included): a private test video is made public in YouTube Studio (2026-12-20).
  if (await hasPublishedSocialPost(db, videoId, "youtube")) return { error: "이 영상은 이미 유튜브에 올라가 있습니다. 비공개 영상은 유튜브 스튜디오에서 공개로 바꾸세요." };
  const { title, description, tags } = buildYoutubeText({ script: video.script, code: video.code, stock: video.stock, siteHost: new URL(siteUrl()).host });
  const socialPostId = await createSocialPost(db, { videoId, platform: "youtube", visibility, title, caption: description, tags, now: new Date() });
  try {
    await enqueueVideo("upload-youtube", { socialPostId });
    // Step 15: a person putting the video out publicly is a human "pass" next to the QA verdict.
    if (visibility === "public") await recordVideoDecision(db, { videoId, human: "pass", now: new Date() });
  } catch {
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: visibility === "private" ? "유튜브에 비공개로 올리는 중입니다. 1~2분 뒤 새로고침하세요." : "유튜브에 공개로 올리는 중입니다. 1~2분 뒤 새로고침하세요." };
}

/**
 * Step 13-1b: re-send the title, description and tags (re-built from the current script) and the
 * cover to a video already on YouTube. Nothing is re-uploaded.
 */
export async function updateYoutubeAction(socialPostId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post || post.platform !== "youtube" || !post.externalId) return { error: "유튜브에 올라간 영상이 아닙니다." };
  if (post.status === "queued" || post.status === "uploading") return { error: "이미 처리 중입니다. 잠시 뒤 새로고침하세요." };
  const video = await getAdminVideo(db, post.videoId);
  if (!video?.script) return { error: "대본이 없습니다." };
  const { title, description, tags } = buildYoutubeText({ script: video.script, code: video.code, stock: video.stock, siteHost: new URL(siteUrl()).host });
  const previous = post.status;
  await updateSocialPost(db, socialPostId, { status: "queued", title, caption: description, tags, error: null });
  try {
    await enqueueVideo("update-youtube", { socialPostId });
  } catch {
    await updateSocialPost(db, socialPostId, { status: previous, error: QUEUE_ERROR });
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "유튜브에 제목·설명·태그와 표지를 다시 보내는 중입니다. 1~5분 뒤 새로고침하세요." };
}

/** Step 13-1d: per-platform auto-upload. On: a QA-passed video goes to YouTube, public. */
export async function setYoutubeAutoUploadAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setAutomation(getDb(), { youtubeAutoUpload: on });
  refresh();
  return {
    ok: true,
    message: on
      ? "유튜브 자동 업로드를 켰습니다. QA를 통과한 영상은 유튜브에 공개로 올라갑니다."
      : "유튜브 자동 업로드를 껐습니다. 영상 상세에서 직접 올립니다.",
  };
}

/**
 * Step 13-2: post a finished video to the connected Threads account (Threads has no private mode;
 * "스레드에서 삭제" takes it down again). The worker adds the /v link as our own reply.
 */
export async function uploadThreadsAction(videoId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const video = await getAdminVideo(db, videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  if (!video.videoKey || (video.status !== "in_review" && video.status !== "distributed")) return { error: "렌더링이 끝난 영상만 올릴 수 있습니다." };
  if (!video.script) return { error: "대본이 없습니다." };
  if (!(await listSocialAccounts(db)).some((a) => a.platform === "threads")) return { error: "채널 연결에서 스레드를 먼저 연결하세요." };
  if (await hasActiveSocialPost(db, videoId, "threads")) return { error: "이미 올리는 중입니다. 잠시 뒤 새로고침하세요." };
  if (await hasPublishedSocialPost(db, videoId, "threads")) return { error: "이 영상은 이미 스레드에 올라가 있습니다." };
  const caption = buildThreadsText({ script: video.script, code: video.code, stock: video.stock });
  const socialPostId = await createSocialPost(db, { videoId, platform: "threads", visibility: "public", title: null, caption, tags: [], now: new Date() });
  try {
    await enqueueVideo("upload-threads", { socialPostId });
    await recordVideoDecision(db, { videoId, human: "pass", now: new Date() });
  } catch {
    await updateSocialPost(db, socialPostId, { status: "failed", error: QUEUE_ERROR });
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "스레드에 올리는 중입니다(영상 처리와 링크 답글까지 1~5분). 잠시 뒤 새로고침하세요." };
}

/** Step 13-2: take a Threads post down (the test-mode undo). */
export async function deleteThreadsAction(socialPostId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post || post.platform !== "threads" || !post.externalId || post.status !== "published") return { error: "스레드에 올라간 게시물이 아닙니다." };
  try {
    await enqueueVideo("delete-threads", { socialPostId });
  } catch {
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "스레드에서 삭제하는 중입니다. 잠시 뒤 새로고침하세요." };
}

/** Step 13-2: per-platform auto-upload. On: a QA-passed video goes to Threads with the link reply. */
export async function setThreadsAutoUploadAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setAutomation(getDb(), { threadsAutoUpload: on });
  refresh();
  return {
    ok: true,
    message: on ? "스레드 자동 업로드를 켰습니다. QA를 통과한 영상은 스레드에 링크 답글과 함께 올라갑니다." : "스레드 자동 업로드를 껐습니다. 영상 상세에서 직접 올립니다.",
  };
}

/**
 * Step 13-3: post a finished video to the connected Instagram account as a Reel (public; Instagram
 * has no private mode and no API delete).
 */
export async function uploadInstagramAction(videoId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const video = await getAdminVideo(db, videoId);
  if (!video) return { error: "영상을 찾을 수 없습니다." };
  if (!video.videoKey || (video.status !== "in_review" && video.status !== "distributed")) return { error: "렌더링이 끝난 영상만 올릴 수 있습니다." };
  if (!video.script) return { error: "대본이 없습니다." };
  if (!(await listSocialAccounts(db)).some((a) => a.platform === "instagram")) return { error: "채널 연결에서 인스타그램을 먼저 연결하세요." };
  if (await hasActiveSocialPost(db, videoId, "instagram")) return { error: "이미 올리는 중입니다. 잠시 뒤 새로고침하세요." };
  if (await hasPublishedSocialPost(db, videoId, "instagram")) return { error: "이 영상은 이미 인스타그램에 올라가 있습니다." };
  const caption = buildInstagramCaption({ script: video.script, code: video.code, stock: video.stock });
  const socialPostId = await createSocialPost(db, { videoId, platform: "instagram", visibility: "public", title: null, caption, tags: [], now: new Date() });
  try {
    await enqueueVideo("upload-instagram", { socialPostId });
    await recordVideoDecision(db, { videoId, human: "pass", now: new Date() });
  } catch {
    await updateSocialPost(db, socialPostId, { status: "failed", error: QUEUE_ERROR });
    return { error: QUEUE_ERROR };
  }
  refresh();
  return { ok: true, message: "인스타그램 릴스에 올리는 중입니다(영상 처리와 주소 댓글까지 1~5분). 잠시 뒤 새로고침하세요." };
}

/**
 * Step 13-3: the API cannot delete a reel. After the operator removes it in the Instagram app, this
 * only marks our record "deleted" (no API call), so the auto-upload switch does not post it again.
 */
export async function markInstagramDeletedAction(socialPostId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post || post.platform !== "instagram" || post.status !== "published") return { error: "인스타그램에 올라간 게시물이 아닙니다." };
  await updateSocialPost(db, socialPostId, { status: "deleted", error: null });
  refresh();
  return { ok: true, message: "삭제됨으로 표시했습니다. 자동 업로드는 이 영상을 다시 올리지 않습니다." };
}

/** Step 13-3: per-platform auto-upload. On: a QA-passed video goes to Instagram Reels with the address comment. */
export async function setInstagramAutoUploadAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  await setAutomation(getDb(), { instagramAutoUpload: on });
  refresh();
  return {
    ok: true,
    message: on ? "인스타그램 릴스 자동 업로드를 켰습니다. QA를 통과한 영상은 릴스로 올라갑니다." : "인스타그램 릴스 자동 업로드를 껐습니다. 영상 상세에서 직접 올립니다.",
  };
}

const MANUAL_NAMES = { tiktok: "틱톡", naver_clip: "네이버 클립" } as const;

/**
 * Step 13-4 upload kit: "올렸어요" after posting by hand on TikTok or Naver Clip. Records the post
 * (with the caption the kit offered) and its link if given; nothing is sent anywhere.
 */
export async function recordManualPostAction(videoId: number, platform: "tiktok" | "naver_clip", rawUrl: string): Promise<ActionResult> {
  await requireAdmin("operator");
  if (platform !== "tiktok" && platform !== "naver_clip") return { error: "직접 올리는 플랫폼이 아닙니다." };
  const url = rawUrl.trim() || null;
  if (url && (url.length > 500 || !isManualPostUrl(platform, url))) {
    return { error: platform === "tiktok" ? "틱톡 게시물 주소(https://www.tiktok.com/...)를 넣으세요." : "네이버 클립 게시물 주소(https://...naver.com/... 또는 naver.me)를 넣으세요." };
  }
  const db = getDb();
  const video = await getAdminVideo(db, videoId);
  if (!video?.script || !video.videoKey) return { error: "렌더링이 끝난 영상만 기록할 수 있습니다." };
  const caption = (platform === "tiktok" ? buildTiktokCaption : buildNaverClipText)({ script: video.script, code: video.code, stock: video.stock });
  try {
    await recordManualPost(db, { videoId, platform, url, caption, now: new Date() });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "기록하지 못했습니다." };
  }
  refresh();
  return { ok: true, message: `${MANUAL_NAMES[platform]}에 올렸다고 기록했습니다.` };
}

/** Step 13-4: removes a hand-made TikTok/Naver Clip record (the post itself is untouched). */
export async function deleteManualPostAction(socialPostId: number): Promise<ActionResult> {
  await requireAdmin("operator");
  if (!(await deleteManualPost(getDb(), socialPostId))) return { error: "지울 수 있는 기록이 아닙니다." };
  refresh();
  return { ok: true, message: "기록을 지웠습니다." };
}

/** Step 13-5: turns the YouTube, Threads and Instagram auto-upload switches on or off together. */
export async function setAllAutoUploadAction(on: boolean): Promise<ActionResult> {
  await requireAdmin("operator");
  const db = getDb();
  await setAllAutoUpload(db, on);
  refresh();
  if (!on) return { ok: true, message: "전체 자동 업로드를 껐습니다. 유튜브·스레드·인스타그램 모두 영상 상세에서 직접 올립니다." };
  const connected = new Set((await listSocialAccounts(db)).map((a) => a.platform));
  const missing = (
    [
      ["youtube", "유튜브"],
      ["threads", "스레드"],
      ["instagram", "인스타그램"],
    ] as const
  )
    .filter(([p]) => !connected.has(p))
    .map(([, name]) => name);
  return {
    ok: true,
    message:
      "전체 자동 업로드를 켰습니다. QA를 통과한 영상은 유튜브·스레드·인스타그램에 공개로 올라갑니다(틱톡·클립은 배포 화면의 업로드 키트)." +
      (missing.length ? ` 연결되지 않은 채널: ${missing.join("·")} — 채널 연결에서 연결해야 올라갑니다.` : ""),
  };
}

/** Step 14: today's views of a hand-posted TikTok / Naver Clip post (the stats table, one per day). */
export async function recordManualStatsAction(socialPostId: number, rawViews: string): Promise<ActionResult> {
  await requireAdmin("operator");
  const views = Number(rawViews.trim());
  if (!rawViews.trim() || !Number.isInteger(views)) return { error: "조회수는 0 이상의 정수로 넣으세요." };
  try {
    await recordManualStats(getDb(), { socialPostId, views, now: new Date() });
  } catch (e) {
    return { error: e instanceof ManualStatsError ? e.message : "저장하지 못했습니다." };
  }
  refresh();
  return { ok: true, message: "조회수를 저장했습니다." };
}
