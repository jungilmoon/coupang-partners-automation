// Step 11-3b: hands a voiced video to GitHub Actions. Builds the render input, makes the AI mood
// backgrounds (optional, free tier), uploads a manifest to R2 and starts render.yml. The run calls
// the site back when the MP4 and thumbnails are in R2. Runs only when an admin asks.
// Ad styles: the worker looks for footage of each scene on Pixabay and Coverr (free) and in our own library together, and, for plan B with
// a video API connected, orders one paid clip. Plan B falls back to plan A, a scene without footage
// shows the product, and with too little footage the classic look is used; the operator is told.
import {
  AD_HERO_SCENE,
  AD_MIN_FOOTAGE,
  AD_SHOTS,
  CLIP_UNCONFIRMED,
  RenderManifestSchema,
  adClipPrompt,
  adPlanHash,
  buildRenderProps,
  getVideoForRender,
  isAdStyle,
  markLibraryClipsUsed,
  footageKey,
  ownFootage,
  recentFootageKeys,
  revertVideoRender,
  saveAdAssets,
  startVideoRender,
  videoRenderKeys,
  type AdAssets,
  type ContentDb,
} from "@repo/content";
import {
  describeClipError,
  describeFootageError,
  drawScene,
  isFinalFootageError,
  generateBackdrops,
  pickFootage,
  pickOtherProducts,
  type AdClips,
  type BackdropImages,
  type ChooseFootage,
  type FootageLibrary,
  type ObjectStorage,
  type QaAi,
  type RenderDispatcher,
} from "@repo/video";
import { randomUUID } from "node:crypto";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface RenderDeps {
  db: ContentDb;
  now: () => Date;
  storage: ObjectStorage;
  images: BackdropImages | null;
  dispatcher: RenderDispatcher;
  /** Stock footage; null without PIXABAY_API_KEY and COVERR_API_KEY: only our own library is used. */
  footage?: FootageLibrary | null;
  /** Matches the clips found to the lines by meaning (one small text request); without it, by words. */
  choose?: ChooseFootage | null;
  /** AD_DRAW_SCENES=true: scenes without footage are drawn by the free image AI. Off: they show the product. */
  drawScenes?: boolean;
  /** Looks at preview pictures and product photos (free); nothing unseen is put in a video. */
  vision?: Pick<QaAi, "describePicture" | "readPhotoText"> | null;
  /** Plan B (paid); null until a video API is connected (AD_CLIP_PROVIDER, AD_CLIP_API_KEY). */
  clips?: AdClips | null;
  /** Reads Coupang product photos (memory only) to choose those of the last screen. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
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

/** Footage, drawn scenes (and the plan B clip) for an ad-style video, or null when it must use the classic look. */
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
  const classic = async (reason: string) => {
    await tell("광고형 대신 기존 방식으로 제작", `이유: ${reason}`);
    return null;
  };
  if (!plan.shots) return classic("예전 대본이라 장면 화면 지시가 없습니다. 대본을 다시 만드세요.");
  const planHash = adPlanHash(plan);
  const before = !fresh && video.adAssets?.planHash === planHash ? video.adAssets : null;
  let assets: AdAssets = before ?? { planHash, footage: plan.shots.map(() => null), pictures: [], clipScene: null };
  const { footage: online, vision } = deps;
  const images = deps.drawScenes ? deps.images : null;
  const note = (scene: number, e: unknown) => console.warn(`[worker] render ${video.code}: scene ${scene + 1} (${sanitizeError(e)})`);
  const describe = (picture: Buffer) => vision!.describePicture(picture);
  let failure: unknown = null;
  // A re-render keeps the clips it has and looks again only for the scenes that are still open.
  const footage = [...assets.footage];
  const openScenes = () => plan.shots!.flatMap((_, i) => (footage[i] || assets.pictures?.includes(i) || assets.clipScene === i ? [] : [i]));
  if (openScenes().length) {
    const starts = video.voice!.scenes.map((s) => s.startMs);
    const seconds = plan.shots.map((_, i) => (starts[i + 1]! - starts[i]!) / 1000);
    // Clips already in this video; for "other pictures, please" those of the last version.
    // Nor clips other videos have shown lately.
    const avoid = [...(video.adAssets?.footage ?? []).flatMap((f) => (f ? [footageKey(f.page)] : [])), ...(await recentFootageKeys(deps.db, { now: deps.now(), exceptVideoId: video.id }))];
    const open = openScenes();
    const found = await pickFootage({
      library: online ?? null,
      own: await ownFootage(deps.db),
      describe: vision ? describe : null,
      choose: deps.choose,
      scenes: open.map((i) => ({ says: video.script!.scenes[i]!.narration, shot: plan.shots![i]!, seconds: seconds[i]! })),
      avoid,
      onNote: (n, e) => {
        failure = e;
        note(open[n]!, e);
      },
    }).catch(() => []);
    open.forEach((i, n) => (footage[i] = found[n] ?? null));
    // One site failing is easy to miss while the other still answers.
    const problems = online?.problems?.() ?? [];
    for (const e of problems) console.warn(`[worker] render ${video.code}: footage search (${sanitizeError(e)})`);
    const refused = problems.find((e) => [401, 403].includes((e as { status?: number }).status ?? 0));
    if (refused && footage.some(Boolean)) await tell("영상 사이트 확인 필요", `${sanitizeError(refused)} ${describeFootageError(refused)}`);
    // Nothing found: the reason must reach the operator, not only the log.
    if (!footage.some(Boolean)) failure ??= refused ?? problems[0] ?? null;
    // "Other pictures, please", but there is no other for this scene: it keeps the one it had.
    if (fresh && video.adAssets?.planHash === planHash) openScenes().forEach((i) => (footage[i] = video.adAssets!.footage[i] ?? null));
    await markLibraryClipsUsed(deps.db, footage, deps.now());
  }
  // A scene without a fitting clip is drawn to match its line: things and places only. A re-render
  // fills in what a used-up quota left open, and keeps the rest (the paid clip too).
  const pictures = [...(assets.pictures ?? [])];
  for (const [i, shot] of plan.shots.entries()) {
    if (footage[i] || pictures.includes(i) || !images || !vision) continue;
    try {
      const picture = await drawScene({ draw: (prompt) => images.scene(prompt), describe, shot });
      if (!picture) continue;
      await deps.storage.put(keys.adScene(i), picture, "image/jpeg");
      pictures.push(i);
    } catch (e) {
      failure = e;
      note(i, e);
      // Used-up quota or a refused token: the other scenes would be refused too.
      if (isFinalFootageError(e)) break;
    }
  }
  const found = footage.filter(Boolean).length + pictures.length;
  if (found < AD_MIN_FOOTAGE) return classic(`${describeFootageError(failure)} (${found}/${AD_SHOTS}장면)`);
  const had = before ? before.footage.filter(Boolean).length + (before.pictures?.length ?? 0) : -1;
  if (found !== had) {
    assets = { ...assets, footage, pictures: pictures.sort((a, b) => a - b) };
    await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
  }
  if (found < AD_SHOTS && found !== had) {
    const missing = plan.shots.flatMap((shot, i) => (footage[i] || pictures.includes(i) ? [] : [`${i + 1}번(${shot.queries[0]})`]));
    await tell("일부 장면을 상품 화면으로 제작", `맞는 실사 영상이 없는 장면: ${missing.join(", ")}.${failure ? ` ${describeFootageError(failure)}` : ""} "자료 영상 보관함"에 넣고 다시 렌더링하면 빈 장면만 채웁니다.`);
  }
  if (video.style !== "ad_b") return { ...assets, clipScene: null };
  if (assets.clipScene !== null) return assets;
  const prompt = adClipPrompt(plan);
  if (!deps.clips || !prompt) {
    await tell("B안 대신 A안으로 제작", "연결된 영상 API가 없어 그 장면도 A안 화면으로 만듭니다(AD_CLIP_PROVIDER, AD_CLIP_API_KEY).");
    return assets;
  }
  const again = "새로 만들려면 영상 상세의 \"다른 화면으로 렌더링\"을 누르세요(유료 요청을 다시 보냅니다).";
  const pending = assets.clipRequest ?? null;
  if (pending === CLIP_UNCONFIRMED) {
    await tell("B안 대신 A안으로 제작", `지난번 유료 요청의 결과를 알 수 없어 다시 보내지 않았습니다. ${again}`);
    return assets;
  }
  const remember = async (clipRequest: string | null) => {
    assets = { ...assets, clipRequest };
    await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
  };
  try {
    // Marked before the paid call, so a crash or a lost answer never leads to a second charge.
    if (!pending) await remember(CLIP_UNCONFIRMED);
    const mp4 = await deps.clips.generate({
      prompt,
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
    // Ad-style videos have their own pictures.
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
    // The last screen of an ad stands for the comparison: up to three other products of the guide.
    const shown = video.script.scenes.find((s) => s.productId !== undefined)?.productId;
    const others = ad ? await pickOtherProducts(video.photoProducts, { except: shown, fetch: deps.fetch ?? globalThis.fetch, readText: deps.vision ? (photo) => deps.vision!.readPhotoText(photo) : null }) : [];
    const manifest = RenderManifestSchema.parse({ renderId, code: video.code, props, voiceKey: video.voiceKey, backdropKeys, ...(ad ? { ad: { footage: ad.footage, pictures: ad.pictures ?? [], clip: ad.clipScene !== null, others } } : {}) });
    await storage.put(keys.manifest, Buffer.from(JSON.stringify(manifest)), "application/json");
    await deps.dispatcher.dispatch({ code: video.code, render_id: renderId });
    // jobs.detail holds numbers only; the code and run id are on the video row.
    return { videoId, scenes: props.scenes.length, backdrops: backdropKeys.filter(Boolean).length, backdropFailed, ...(ad ? { footage: ad.footage.filter(Boolean).length, pictures: ad.pictures?.length ?? 0, adClip: ad.clipScene === null ? 0 : 1, others: others.length } : {}) };
  } catch (e) {
    await revertVideoRender(db, { videoId, renderId, previousStatus, error: describeRenderError(e), now: deps.now() });
    throw e;
  }
}
