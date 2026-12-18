// Step 11-3b: hands a voiced video to GitHub Actions. Builds the render input, makes the AI mood
// backgrounds (optional, free tier), uploads a manifest to R2 and starts render.yml. The run calls
// the site back when the MP4 and thumbnails are in R2. Runs only when an admin asks.
import {
  RenderManifestSchema,
  buildRenderProps,
  getVideoForRender,
  revertVideoRender,
  startVideoRender,
  videoRenderKeys,
  type ContentDb,
} from "@repo/content";
import { generateBackdrops, type BackdropImages, type ObjectStorage, type RenderDispatcher } from "@repo/video";
import { randomUUID } from "node:crypto";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface RenderDeps {
  db: ContentDb;
  now: () => Date;
  storage: ObjectStorage;
  images: BackdropImages | null;
  dispatcher: RenderDispatcher;
  newId?: () => string;
}

/** Korean reason shown on the video row, in jobs and in alerts. */
export function describeRenderError(e: unknown): string {
  const err = e as { name?: string; status?: number; message?: string };
  if (err?.name === "GithubDispatchError") {
    if (err.status === 401 || err.status === 403) return "GitHub가 토큰을 거부했습니다. GitHub 토큰(GITHUB_RENDER_TOKEN)의 기간과 Actions 쓰기 권한을 확인하세요.";
    if (err.status === 404) return "GitHub에서 렌더링 워크플로(render.yml)를 찾지 못했습니다. 저장소 이름과 토큰의 저장소 범위를 확인하세요.";
    if (err.status === 422) return "GitHub가 렌더링 실행 요청을 거부했습니다(워크플로 입력이나 브랜치 확인).";
    return `GitHub 실행 요청 오류입니다: ${sanitizeError(e)}`;
  }
  if (err?.name === "VideoStateError") return err.message ?? "영상 상태가 맞지 않습니다.";
  if (err?.name === "DailyLimitError") return "오늘 렌더링 한도(하루 10회, GitHub Actions 무료 시간 보호)를 다 썼습니다. 내일(KST) 다시 렌더링하세요.";
  if (/R2 upload failed/.test(err?.message ?? "")) return `렌더링 파일 저장(R2)에 실패했습니다: ${sanitizeError(e)}`;
  return sanitizeError(e);
}

export async function runRenderVideo(deps: RenderDeps, { videoId }: { videoId: number }): Promise<JobDetail> {
  const { db, storage } = deps;
  const video = await getVideoForRender(db, videoId);
  if (!video) throw new Error(`영상 #${videoId}을 찾을 수 없습니다.`);
  if (!video.script) throw new Error("영상에 대본이 없습니다. 대본부터 만드세요.");
  if (!video.voice || !video.voiceKey) throw new Error("영상에 음성이 없습니다. 음성부터 만드세요.");
  // Checks the timing and the 60-second budget before anything is spent.
  const props = buildRenderProps({ code: video.code, script: video.script, voice: video.voice, topic: video.postTitle, productImages: video.productImages });

  const renderId = (deps.newId ?? randomUUID)();
  const { previousStatus } = await startVideoRender(db, { videoId, renderId, now: deps.now() });
  try {
    const keys = videoRenderKeys(video.code);
    // Backgrounds are a nice-to-have: without a token or within the daily cap, render without them.
    let images: Buffer[] = [];
    let backdropFailed = 0;
    if (deps.images) {
      try {
        images = await generateBackdrops(deps.images, props.scenes.map((s) => s.backdrop));
      } catch (e) {
        backdropFailed = 1;
        console.warn(`[worker] render ${video.code}: rendering without AI backgrounds (${sanitizeError(e)})`);
      }
    }
    const backdropKeys: (string | null)[] = [];
    for (let i = 0; i < props.scenes.length; i++) {
      const img = images[i];
      if (!img) {
        backdropKeys.push(null);
        continue;
      }
      await storage.put(keys.backdrop(i), img, "image/jpeg");
      backdropKeys.push(keys.backdrop(i));
    }
    const manifest = RenderManifestSchema.parse({ renderId, code: video.code, props, voiceKey: video.voiceKey, backdropKeys });
    await storage.put(keys.manifest, Buffer.from(JSON.stringify(manifest)), "application/json");
    await deps.dispatcher.dispatch({ code: video.code, render_id: renderId });
    // jobs.detail holds numbers only; the code and run id are on the video row.
    return { videoId, scenes: props.scenes.length, backdrops: backdropKeys.filter(Boolean).length, backdropFailed };
  } catch (e) {
    await revertVideoRender(db, { videoId, renderId, previousStatus, error: describeRenderError(e), now: deps.now() });
    throw e;
  }
}
