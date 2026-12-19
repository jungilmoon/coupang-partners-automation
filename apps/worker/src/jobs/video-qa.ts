// Step 12: QA of a rendered video. Uses the exact render input (the manifest in R2), the
// measurements GitHub Actions took, a Whisper transcript of the narration and the text a vision
// model reads off each product photo (Workers AI free tier), then computes the verdict with evaluateQa. A render
// problem triggers one automatic re-render; content problems are left to a person.
import {
  QA_MAX_AUTO_RETRIES,
  RenderManifestSchema,
  evaluateQa,
  fetchCoupangImage,
  getVideoForQa,
  photoFindingFromText,
  recentVideoNarrations,
  saveQaReport,
  sayableName,
  videoRenderKeys,
  type ContentDb,
  type ProductPhotoFinding,
} from "@repo/content";
import { WORKERS_AI_QUOTA_MESSAGE, isWorkersAiQuotaError, type ObjectStorage, type QaAi } from "@repo/video";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface QaDeps {
  db: ContentDb;
  now: () => Date;
  storage: ObjectStorage;
  /** null without the Workers AI token: those checks are reported as skipped. */
  ai: QaAi | null;
  fetch: Fetch;
  /** Queues render-video again (one automatic retry after a render problem). */
  requeueRender: (videoId: number) => Promise<void>;
}

export async function runQaVideo(deps: QaDeps, { videoId }: { videoId: number }): Promise<JobDetail> {
  const { db, storage, ai } = deps;
  const video = await getVideoForQa(db, videoId);
  if (!video) throw new Error(`영상 #${videoId}을 찾을 수 없습니다.`);
  if (video.status !== "in_review" || !video.videoKey) throw new Error("렌더링이 끝난(검수 대기) 영상만 QA할 수 있습니다.");
  if (!video.script || !video.voiceKey) throw new Error("영상에 대본이나 음성이 없습니다.");

  // What was actually rendered: the manifest the run used.
  const manifest = RenderManifestSchema.parse(JSON.parse((await storage.get(videoRenderKeys(video.code).manifest)).toString("utf8")));
  const props = manifest.props;

  let transcript: string | null = null;
  // Set once Cloudflare says the free daily allocation is used up: no more AI calls in this check.
  let aiNote: string | null = null;
  const noteAiError = (e: unknown) => {
    if (isWorkersAiQuotaError(e)) aiNote = WORKERS_AI_QUOTA_MESSAGE;
  };
  if (ai) {
    try {
      // Product names as a hint: Whisper otherwise mishears rare names ("레디홈" → "레디온", 2026-12-18).
      const hint = video.script.scenes.filter((s) => s.kind === "product").map((s) => sayableName(s.caption)).join(", ");
      transcript = await ai.transcribe(await storage.get(video.voiceKey), hint);
    } catch (e) {
      noteAiError(e);
      console.warn(`[worker] qa ${video.code}: transcript skipped (${sanitizeError(e)})`);
    }
  }

  const productPhotos: ProductPhotoFinding[] = [];
  for (const [sceneIndex, scene] of props.scenes.entries()) {
    if (!scene.productImage || !ai) continue;
    if (aiNote) {
      productPhotos.push({ sceneIndex, error: aiNote });
      continue;
    }
    try {
      const image = await fetchCoupangImage(scene.productImage, deps.fetch);
      if (!image) throw new Error("상품 사진을 받지 못했습니다");
      productPhotos.push(photoFindingFromText(sceneIndex, await ai.readPhotoText(image)));
    } catch (e) {
      noteAiError(e);
      productPhotos.push({ sceneIndex, error: sanitizeError(e) });
    }
  }

  const now = deps.now();
  const report = evaluateQa(
    {
      props,
      script: video.script,
      allowedNumbersText: video.allowedNumbersText,
      measurements: video.qa.measurements ?? null,
      transcript,
      productPhotos,
      aiNote,
      recentScripts: await recentVideoNarrations(db, { excludeVideoId: videoId, now }),
    },
    now,
  );
  const retry = report.technicalFailure && video.qa.autoRetries < QA_MAX_AUTO_RETRIES;
  await saveQaReport(db, { videoId, report, autoRetries: video.qa.autoRetries + (retry ? 1 : 0) });
  if (retry) await deps.requeueRender(videoId);
  return {
    videoId,
    failed: report.items.filter((i) => i.status === "fail").length,
    skipped: report.items.filter((i) => i.status === "skip").length,
    retried: retry ? 1 : 0,
  };
}
