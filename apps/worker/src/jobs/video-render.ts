// Step 11-3b: hands a voiced video to GitHub Actions. Builds the render input, makes the AI mood
// backgrounds (optional, free tier), uploads a manifest to R2 and starts render.yml. The run calls
// the site back when the MP4 and thumbnails are in R2. Runs only when an admin asks.
// Ad styles: the worker draws the AI person pictures first (and, for plan B, one paid clip). Plan B
// falls back to plan A, and plan A to the classic look; the operator is told either way.
import {
  AD_CLIP_STARTS,
  AD_HERO_SCENE,
  CLIP_UNCONFIRMED,
  RenderManifestSchema,
  adClipPrompt,
  adPlanHash,
  buildRenderProps,
  getVideoForRender,
  isAdStyle,
  revertVideoRender,
  saveAdAssets,
  startVideoRender,
  videoRenderKeys,
  type AdAssets,
  type ContentDb,
} from "@repo/content";
import { describeClipError, generateAdFrames, generateBackdrops, type AdClips, type AdImages, type BackdropImages, type ObjectStorage, type RenderDispatcher } from "@repo/video";
import { randomUUID } from "node:crypto";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface RenderDeps {
  db: ContentDb;
  now: () => Date;
  storage: ObjectStorage;
  images: BackdropImages | null;
  dispatcher: RenderDispatcher;
  /** null without the Workers AI token: ad-style videos then render in the classic look. */
  adImages?: AdImages | null;
  /** Plan B (paid); null until the operator sets the Higgsfield API keys. */
  clips?: AdClips | null;
  /** A one-hour signed URL of our own R2 file (the clip's first frame). */
  presign?: (key: string) => string;
  notify?: (title: string, detail: string) => Promise<void>;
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

/** Pictures (and the plan B clip) for an ad-style video, or null when it must use the classic look. */
async function prepareAdAssets(
  deps: RenderDeps,
  video: NonNullable<Awaited<ReturnType<typeof getVideoForRender>>>,
  { renderId, fresh }: { renderId: string; fresh: boolean },
): Promise<AdAssets | null> {
  const plan = video.script?.ad;
  if (!plan || !isAdStyle(video.style)) return null;
  const keys = videoRenderKeys(video.code);
  const tell = async (title: string, detail: string) => {
    await deps.notify?.(title, `영상 ${video.code}: ${detail}`).catch(() => undefined);
  };
  const planHash = adPlanHash(plan);
  let assets = !fresh && video.adAssets?.planHash === planHash ? video.adAssets : null;
  if (!assets) {
    try {
      if (!deps.adImages) throw new Error("CLOUDFLARE_AI_TOKEN is not set");
      const frames = await generateAdFrames(deps.adImages, {
        plan,
        productNames: video.productNames,
        onFrame: (id, jpg) => deps.storage.put(keys.adFrame(id), jpg, "image/jpeg"),
        onSkip: (id, e) => console.warn(`[worker] render ${video.code}: ad frame ${id} skipped (${sanitizeError(e)})`),
      });
      assets = { planHash, frames, clipScene: null };
      await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
    } catch (e) {
      console.warn(`[worker] render ${video.code}: no ad pictures (${sanitizeError(e)})`);
      await tell("AI 인물 이미지 실패", `기존 방식으로 만듭니다. 이유: ${(e as { name?: string }).name === "DailyLimitError" ? "오늘 이미지 한도를 다 썼습니다." : sanitizeError(e)}`);
      return null;
    }
  }
  if (video.style !== "ad_b") return { ...assets, clipScene: null };
  if (assets.clipScene !== null) return assets;
  const { frames } = assets;
  const start = AD_CLIP_STARTS.find((id) => frames.includes(id));
  if (!deps.clips || !deps.presign || !start) {
    await tell("B안 대신 A안으로 제작", "Higgsfield API 키가 없어 AI 영상 장면을 만들지 못했습니다.");
    return assets;
  }
  const again = "새로 만들려면 영상 상세의 \"AI 장면 새로 그려서 렌더링\"을 누르세요(유료 요청을 다시 보냅니다).";
  const pending = assets.clipRequest ?? null;
  if (pending === CLIP_UNCONFIRMED) {
    await tell("B안 대신 A안으로 제작", `지난번 유료 요청의 결과를 알 수 없어 다시 보내지 않았습니다. ${again}`);
    return assets;
  }
  const remember = async (clipRequest: string | null) => {
    assets = { ...assets!, clipRequest };
    await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
  };
  try {
    // Marked before the paid call, so a crash or a lost answer never leads to a second charge.
    if (!pending) await remember(CLIP_UNCONFIRMED);
    const mp4 = await deps.clips.generate({
      imageUrl: deps.presign(keys.adFrame(start)),
      prompt: adClipPrompt(plan),
      ...(pending ? { requestId: pending } : {}),
      onSubmitted: remember,
    });
    await deps.storage.put(keys.adClip, mp4, "video/mp4");
    assets = { ...assets, clipScene: AD_HERO_SCENE };
    // Saved at once: a paid clip must survive a failed dispatch.
    await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
  } catch (e) {
    console.warn(`[worker] render ${video.code}: no plan B clip (${sanitizeError(e)})`);
    const err = e as { name?: string; rejected?: boolean };
    // Nothing was started: the next render may simply try again.
    const notSent = !pending && (err.name === "DailyLimitError" || err.rejected === true);
    if (notSent) await remember(null);
    await tell("B안 대신 A안으로 제작", notSent ? describeClipError(e) : `${describeClipError(e)} 다시 렌더링하면 같은 요청을 이어서 확인합니다. ${again}`);
  }
  return assets;
}

export async function runRenderVideo(deps: RenderDeps, { videoId, freshImages = false }: { videoId: number; freshImages?: boolean }): Promise<JobDetail> {
  const { db, storage } = deps;
  const video = await getVideoForRender(db, videoId);
  if (!video) throw new Error(`영상 #${videoId}을 찾을 수 없습니다.`);
  if (!video.script) throw new Error("영상에 대본이 없습니다. 대본부터 만드세요.");
  if (!video.voice || !video.voiceKey) throw new Error("영상에 음성이 없습니다. 음성부터 만드세요.");
  // Checks the timing and the 60-second budget before anything is spent.
  const base = { code: video.code, script: video.script, voice: video.voice, topic: video.postTitle, productImages: video.productImages };
  buildRenderProps(base);

  const renderId = (deps.newId ?? randomUUID)();
  const { previousStatus } = await startVideoRender(db, { videoId, renderId, now: deps.now() });
  try {
    const keys = videoRenderKeys(video.code);
    const ad = await prepareAdAssets(deps, video, { renderId, fresh: freshImages });
    const props = buildRenderProps(ad ? { ...base, style: video.style, clipScene: ad.clipScene } : base);
    // Backgrounds are a nice-to-have: without a token or within the daily cap, render without them.
    let images: Buffer[] = [];
    let backdropFailed = 0;
    // Ad-style videos show the AI person instead.
    if (deps.images && !ad) {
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
    const manifest = RenderManifestSchema.parse({ renderId, code: video.code, props, voiceKey: video.voiceKey, backdropKeys, ...(ad ? { ad: { frames: ad.frames, clip: ad.clipScene !== null } } : {}) });
    await storage.put(keys.manifest, Buffer.from(JSON.stringify(manifest)), "application/json");
    await deps.dispatcher.dispatch({ code: video.code, render_id: renderId });
    // jobs.detail holds numbers only; the code and run id are on the video row.
    return { videoId, scenes: props.scenes.length, backdrops: backdropKeys.filter(Boolean).length, backdropFailed, ...(ad ? { adFrames: ad.frames.length, adClip: ad.clipScene === null ? 0 : 1 } : {}) };
  } catch (e) {
    await revertVideoRender(db, { videoId, renderId, previousStatus, error: describeRenderError(e), now: deps.now() });
    throw e;
  }
}
