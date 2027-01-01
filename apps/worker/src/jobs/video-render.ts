// Step 11-3b: hands a voiced video to GitHub Actions. Builds the render input, makes the AI mood
// backgrounds (optional, free tier), uploads a manifest to R2 and starts render.yml. The run calls
// the site back when the MP4 and thumbnails are in R2. Runs only when an admin asks.
// Ad styles: the worker looks for real footage of each scene on Pixabay and Coverr (free) and in our own library together,
// then for real photos, and, for plan B with a video API connected, orders one paid clip. Plan B falls back to plan A and a
// scene without footage shows the product; the operator is told. It never falls back to the old look (2026-12-31).
// When a free limit keeps pictures from being checked, the render waits and is tried again by itself.
import {
  AD_HERO_SCENE,
  AD_SHOTS,
  CLIP_UNCONFIRMED,
  RenderManifestSchema,
  adClipPrompt,
  adPlanHash,
  buildRenderProps,
  getVideoForRender,
  isAdStyle,
  markLibraryClipsUsed,
  ownFootage,
  recentFootageKeys,
  revertVideoRender,
  saveAdAssets,
  footageKey,
  shownFootage,
  VideoStateError,
  startVideoRender,
  videoRenderKeys,
  type AdAssets,
  type ContentDb,
} from "@repo/content";
import {
  describeClipError,
  describeFootageError,
  drawScene,
  isPickedPhoto,
  readStockPhoto,
  isFinalFootageError,
  isPassingFootageError,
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
import { videoLabel } from "./shared";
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

/** A free limit is used up: nothing is wrong with the video, it is made once the limit is back. */
export class FootageWaitError extends Error {
  constructor(
    reason: string,
    readonly waitId: string,
  ) {
    super(`${RENDER_WAITING} (${reason})`);
    this.name = "FootageWaitError";
  }
}
export const RENDER_WAITING = "무료 한도가 풀리면 저절로 다시 만듭니다";
const isUsedUp = (e: unknown) => (e as { name?: string } | null)?.name === "DailyLimitError" || (e as { status?: number } | null)?.status === 429;

/** Korean reason shown on the video row, in jobs and in alerts. */
export function describeRenderError(e: unknown): string {
  const err = e as { name?: string; status?: number; message?: string };
  if (err?.name === "GithubDispatchError") {
    if (err.status === 401 || err.status === 403) return "GitHub가 토큰을 거부했습니다. GitHub 토큰(GITHUB_RENDER_TOKEN)의 기간과 Actions 쓰기 권한을 확인하세요.";
    if (err.status === 404) return "GitHub에서 렌더링 워크플로(render.yml)를 찾지 못했습니다. 저장소 이름과 토큰의 저장소 범위를 확인하세요.";
    if (err.status === 422) return "GitHub가 렌더링 실행 요청을 거부했습니다(워크플로 입력이나 브랜치 확인).";
    return `GitHub 실행 요청 오류입니다: ${sanitizeError(e)}`;
  }
  if (err?.name === "VideoStateError" || err?.name === "FootageWaitError") return err.message ?? "영상 상태가 맞지 않습니다.";
  if (err?.name === "DailyLimitError") return "오늘 렌더링 한도(하루 10회, GitHub Actions 무료 시간 보호)를 다 썼습니다. 내일(KST) 다시 렌더링하세요.";
  if (/R2 upload failed/.test(err?.message ?? "")) return `렌더링 파일 저장(R2)에 실패했습니다: ${sanitizeError(e)}`;
  return sanitizeError(e);
}

/** "https://pixabay.com/photos/car-windshield-travel-2595418/" → "car windshield travel". */
const photoWords = (page: string) => (page.split("/").filter(Boolean).pop() ?? "").replace(/-?\d+$/, "").replaceAll("-", " ");

/** Footage, photos (and the plan B clip) for an ad-style video; null for a video made with the old look. */
async function prepareAdAssets(
  deps: RenderDeps,
  video: NonNullable<Awaited<ReturnType<typeof getVideoForRender>>>,
  { renderId, fresh, wait, patient }: { renderId: string; fresh: boolean; wait: boolean; patient: boolean },
): Promise<AdAssets | null> {
  const plan = video.script?.ad;
  if (!isAdStyle(video.style)) return null;
  if (!plan?.shots) throw new VideoStateError("예전 대본이라 장면 화면 지시가 없습니다. 대본을 다시 만드세요.");
  const keys = videoRenderKeys(video.code);
  const tell = async (title: string, detail: string) => {
    await deps.notify?.(title, `${await videoLabel(deps.db, { videoId: video.id })}: ${detail}`).catch(() => undefined);
  };
  const planHash = adPlanHash(plan);
  const before = !fresh && video.adAssets?.planHash === planHash ? video.adAssets : null;
  let assets: AdAssets = before ?? { planHash, footage: plan.shots.map(() => null), pictures: [], clipScene: null };
  const { footage: online, vision } = deps;
  const images = deps.drawScenes ? deps.images : null;
  const note = (scene: number, e: unknown) => console.warn(`[worker] render ${video.code}: scene ${scene + 1} (${sanitizeError(e)})`);
  const describe = (picture: Buffer) => vision!.describePicture(picture);
  let failure: unknown = null;
  /** Scenes left open because a free limit is used up. */
  const waiting = new Set<number>();
  // A re-render keeps the clips it has and looks again only for the scenes that are still open.
  const footage = [...assets.footage];
  const photos = [...(assets.photos ?? [])];
  const samePlan = video.adAssets?.planHash === planHash ? video.adAssets : null;
  let old = fresh && samePlan ? { footage: samePlan.footage.map((f, i) => f ?? samePlan.old?.footage[i] ?? null), photos: samePlan.photos ?? [] } : before?.old;
  const openScenes = () => plan.shots!.flatMap((_, i) => (footage[i] || assets.pictures?.includes(i) || photos.some((p) => p.scene === i) || assets.clipScene === i ? [] : [i]));
  if (openScenes().length) {
    const starts = video.voice!.scenes.map((s) => s.startMs);
    const seconds = plan.shots.map((_, i) => (starts[i + 1]! - starts[i]!) / 1000);
    // "Other pictures, please": not those of the last version.
    const avoid = [...(fresh ? shownFootage(video.adAssets) : []), ...(old?.footage ?? []).flatMap((f) => (f ? [footageKey(f.page)] : [])), ...(old?.photos ?? []).map((p) => footageKey(p.page))];
    const open = openScenes();
    const own = await ownFootage(deps.db);
    const found = await pickFootage({
      library: online ?? null,
      own,
      describe: vision ? describe : null,
      choose: deps.choose,
      scenes: open.map((i) => ({ says: video.script!.scenes[i]!.narration, shot: plan.shots![i]!, seconds: seconds[i]! })),
      avoid,
      settle: !wait,
      recent: await recentFootageKeys(deps.db, { now: deps.now(), exceptVideoId: video.id }),
      taken: [...footage.flatMap((f, i) => (f ? [{ page: f.page, startSec: f.startSec, seconds: seconds[i]! }] : [])), ...photos.map((p) => ({ page: p.page, startSec: 0, seconds: 1 }))],
      onNote: (n, e) => {
        failure = e;
        if (isUsedUp(e)) waiting.add(open[n]!);
        note(open[n]!, e);
      },
    }).catch(() => []);
    for (const [n, i] of open.entries()) {
      const pick = found[n] ?? null;
      if (!isPickedPhoto(pick)) {
        footage[i] = pick;
        continue;
      }
      try {
        // Its address stops working within a day, so the photo itself is kept with this one video.
        await deps.storage.put(keys.adScene(i), await readStockPhoto(pick.photo, deps.fetch), "image/jpeg");
        photos.push({ scene: i, page: pick.page });
      } catch (e) {
        failure = e;
        note(i, e);
      }
    }
    // One site failing is easy to miss while the other still answers.
    const problems = online?.problems?.() ?? [];
    for (const e of problems) console.warn(`[worker] render ${video.code}: footage search (${sanitizeError(e)})`);
    const refused = problems.find((e) => [401, 403].includes((e as { status?: number }).status ?? 0));
    if (refused && footage.some(Boolean)) await tell("영상 사이트 확인 필요", `${sanitizeError(refused)} ${describeFootageError(refused)}`);
    // Nothing found: the reason must reach the operator, not only the log.
    if (!footage.some(Boolean)) failure ??= refused ?? problems[0] ?? null;
    // A site was down the whole time: worth one wait, but no more (the other site's clips are kept).
    const outage = wait && patient ? problems.find(isPassingFootageError) : undefined;
    if (outage) {
      for (const i of openScenes()) waiting.add(i);
      if (waiting.size) failure = outage;
    }
    // "Other pictures, please", but there is no other for this scene: it keeps the one it had, if that still
    // fits its line (2027-01-01: an empty room stayed in a story about a car). Not asked = not known: kept.
    const kept = old ? openScenes().filter((i) => !(wait && waiting.has(i)) && (old!.footage[i] || old!.photos.some((p) => p.scene === i))) : [];
    const wordsOf = (i: number) => {
      const f = old!.footage[i];
      return f ? (own.find((c) => c.id === f.id)?.shows ?? f.title) : photoWords(old!.photos.find((p) => p.scene === i)!.page);
    };
    const asked = kept.filter((i) => wordsOf(i).trim());
    const fits = asked.length && deps.choose
      ? await deps.choose(
          asked.map((i) => ({
            says: video.script!.scenes[i]!.narration,
            picture: plan.shots![i]!.picture,
            seconds: Math.round(seconds[i]! * 10) / 10,
            candidates: [{ id: `before-${i}`, shows: wordsOf(i), ...(old!.footage[i] ? { length: 60 } : { photo: true as const }) }],
          })),
          [],
        ).catch(() => null)
      : null;
    const dropped = fits ? asked.filter((_, n) => !fits[n]?.length) : [];
    // Forgotten for good: a later render must not bring it back when the model cannot be asked.
    if (old && dropped.length) old = { footage: old.footage.map((f, i) => (dropped.includes(i) ? null : f)), photos: old.photos.filter((p) => !dropped.includes(p.scene)) };
    for (const i of kept) {
      if (dropped.includes(i)) continue;
      footage[i] = old!.footage[i] ?? null;
      const photo = footage[i] ? undefined : old!.photos.find((p) => p.scene === i);
      if (photo) photos.push(photo);
    }
    await markLibraryClipsUsed(deps.db, footage, deps.now());
  }
  // A scene without a fitting clip is drawn to match its line: things and places only. A re-render
  // fills in what a used-up quota left open, and keeps the rest (the paid clip too).
  const pictures = [...new Set([...(assets.pictures ?? []), ...photos.map((p) => p.scene)])];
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
  const had = before ? before.footage.filter(Boolean).length + (before.pictures?.length ?? 0) : -1;
  const waits = wait && openScenes().some((i) => waiting.has(i) && !pictures.includes(i));
  if (found !== had || waits) {
    assets = { ...assets, footage, pictures: pictures.sort((a, b) => a - b), ...(photos.length ? { photos } : {}), ...(old ? { old } : {}), ...(waits ? { waitId: renderId } : {}) };
    await saveAdAssets(deps.db, { videoId: video.id, renderId, assets });
  }
  // What was found is kept above; the open scenes are looked for again once the limit is back.
  if (waits) throw new FootageWaitError(describeFootageError(failure), renderId);
  if (found < AD_SHOTS && found !== had) {
    const missing = plan.shots.flatMap((shot, i) => (footage[i] || pictures.includes(i) ? [] : [`${i + 1}번(${shot.queries[0]})`]));
    await tell("일부 장면을 상품 화면으로 제작", `맞는 영상과 사진이 없는 장면: ${missing.join(", ")}.${failure ? ` ${describeFootageError(failure)}` : ""}`);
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

export async function runRenderVideo(deps: RenderDeps, { videoId, freshImages = false, wait = true, patient = true }: { videoId: number; freshImages?: boolean; wait?: boolean; /** First try: also wait when a footage site is down. */ patient?: boolean }): Promise<JobDetail> {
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
    const ad = await prepareAdAssets(deps, video, { renderId, fresh: freshImages, wait, patient });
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
    const manifest = RenderManifestSchema.parse({ renderId, code: video.code, props, voiceKey: video.voiceKey, backdropKeys, ...(ad ? { ad: { footage: ad.footage, pictures: ad.pictures ?? [], photos: (ad.photos ?? []).map((p) => p.scene), clip: ad.clipScene !== null, others } } : {}) });
    await storage.put(keys.manifest, Buffer.from(JSON.stringify(manifest)), "application/json");
    await deps.dispatcher.dispatch({ code: video.code, render_id: renderId });
    // jobs.detail holds numbers only; the code and run id are on the video row.
    return { videoId, scenes: props.scenes.length, backdrops: backdropKeys.filter(Boolean).length, backdropFailed, ...(ad ? { footage: ad.footage.filter(Boolean).length, pictures: ad.pictures?.length ?? 0, photos: ad.photos?.length ?? 0, adClip: ad.clipScene === null ? 0 : 1, others: others.length } : {}) };
  } catch (e) {
    await revertVideoRender(db, { videoId, renderId, previousStatus, error: describeRenderError(e), now: deps.now() });
    throw e;
  }
}
