// Real footage for the ad-style videos: the Pixabay and Coverr APIs, free and licensed for ads (2026-12-31;
// Pexels has stopped giving out keys). Only the official APIs are used, cached for 24 hours and recorded in api_usage
// before it is sent. The worker keeps addresses only; GitHub Actions downloads the chosen clips for one
// render. Docs: https://api.coverr.co/docs/videos/ · Licence: https://coverr.co/license
// https://pixabay.com/api/docs/#api_search_videos · Licence: https://pixabay.com/service/license-summary/
import {
  footageFits,
  footageKey,
  isPixabayPageUrl,
  isPixabayPhotoPageUrl,
  isPixabayPhotoUrl,
  isStockPageUrl,
  isStockPictureUrl,
  isStockVideoUrl,
  isScenePicturePrompt,
  answersLogo,
  showsLettering,
  isUnsuitable,
  hasPeople,
  scenePicturePrompt,
  shownIn,
  type AdShot,
  type ContentDb,
  type Footage,
  type StockClip,
} from "@repo/content";
import { z } from "zod";
import type { ChooseFootage } from "./choose";
import { readCache, reserveDailyCall, writeCache } from "../references/usage";

export const FOOTAGE_PROVIDER = "coverr";
/** Searches a day: up to 18 a video. The free key also allows 50 an hour; beyond that scenes show the product. */
export const FOOTAGE_DAILY_SEARCHES = 150;
const CACHE_MS = 24 * 3_600_000;
const PER_PAGE = 25;
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
/** Clips looked at per scene (a free vision call each). */
export const FOOTAGE_CHECKS = 3;
const SECOND_CANDIDATES = 70;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class FootageError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "FootageError";
  }
}

export interface FootageLibrary {
  search(query: string): Promise<StockClip[]>;
  /** One preview picture, in memory only. */
  picture(url: string): Promise<Buffer>;
  /** What went wrong at one of several libraries while another still answered. */
  problems?(): unknown[];
}

/** Korean reason for the operator's notice. */
export function describeFootageError(e: unknown): string {
  const err = e as { name?: string; status?: number } | null;
  if (err?.name === "DailyLimitError") return "오늘 화면을 찾거나 그리는 한도를 다 썼습니다.";
  if (err?.name === "WorkersAiQaError" || err?.name === "WorkersAiError") return err.status === 429 ? "화면을 그리고 확인하는 Cloudflare 무료 한도를 다 썼습니다(24시간 안에 다시 풀림)." : "화면을 그리거나 확인하지 못했습니다(Cloudflare 오류).";
  if (err?.name === "FootageError") {
    if (err.status === 401 || err.status === 403) return "영상 사이트가 API 키를 거부했습니다. PIXABAY_API_KEY와 COVERR_API_KEY를 확인하세요.";
    if (err.status === 429) return "영상 사이트의 시간당 한도를 넘었습니다.";
  }
  if (err?.name === "FootageError") return "영상 사이트에 연결하지 못했습니다.";
  return err ? "화면을 만들다가 오류가 났습니다." : "대본에 맞는 화면을 만들지 못했습니다.";
}

const Answer = z.object({
  hits: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string().nullish(),
      tags: z.array(z.string()).nullish(),
      slug: z.string(),
      duration: z.coerce.number(),
      max_height: z.coerce.number().nullish(),
      is_premium: z.boolean(),
      is_ai_generated: z.boolean(),
      thumbnail: z.string(),
      urls: z.object({ mp4: z.string() }).nullish(),
    }),
  ),
});

/** Pixabay hands out about three photos every few seconds (measured 2026-12-31), then answers 429 for a moment. */
const BUSY_PAUSE_MS = 4000;
const BUSY_TRIES = 4;

async function readPicture(url: string, fetch: Fetch, pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))): Promise<Buffer> {
  if (!isStockPictureUrl(url)) throw new FootageError(400, "not a stock preview picture");
  const get = () => fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  let res = await get();
  for (let n = 1; res.status === 429 && n < BUSY_TRIES; n++) {
    await pause(BUSY_PAUSE_MS);
    res = await get();
  }
  // Never the CDN's own status: one closed picture says nothing about the key or the other clips.
  const body = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  if (!body?.length || body.length > MAX_PICTURE_BYTES) throw new FootageError(502, "the preview picture cannot be read");
  return body;
}

export function createCoverrFootage({ apiKey, db, fetch = globalThis.fetch, now = () => new Date() }: { apiKey: string; db: ContentDb; fetch?: Fetch; now?: () => Date }): FootageLibrary {
  return {
    async search(query) {
      const q = query.trim().toLowerCase();
      const cacheKey = `coverr:real2:${q}`;
      const cached = await readCache<StockClip[]>(db, cacheKey, now());
      if (cached) return cached;
      await reserveDailyCall(db, { provider: FOOTAGE_PROVIDER, endpoint: "video-search", limit: FOOTAGE_DAILY_SEARCHES, now: now() });
      const res = await fetch(`https://api.coverr.co/videos?${new URLSearchParams({ query: q, filter: "is_ai_generated:false,is_premium:false", urls: "true", page_size: String(PER_PAGE) })}`, {
        headers: { "x-api-key": apiKey },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        // The hourly limit also comes as a 403 ("Exceeded query limit"): not a refused key.
        const limited = res.status === 403 && /limit/i.test(await res.text().catch(() => ""));
        throw new FootageError(limited ? 429 : res.status, `Coverr search failed: HTTP ${res.status}${limited ? " (query limit)" : ""}`);
      }
      const parsed = Answer.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new FootageError(502, "Coverr answered in an unknown format");
      const clips = parsed.data.hits.flatMap((v): StockClip[] => {
        const page = `https://coverr.co/videos/${v.slug}`;
        const link = v.urls?.mp4 ?? "";
        // Most clips lie on their side: the middle is cut out, so a small file would look soft.
        if (v.is_premium || v.is_ai_generated || (v.max_height ?? 0) < 1080 || !isStockVideoUrl(link) || !isStockPageUrl(page) || !isStockPictureUrl(v.thumbnail)) return [];
        return [{ id: v.id, page, title: v.title.trim().slice(0, 100), about: [v.description ?? "", ...(v.tags ?? [])].join(", "), durationSec: v.duration, link, picture: v.thumbnail.replace(/([?&]width=)\d+/, (_, name: string) => `${name}1280`) }];
      });
      await writeCache(db, cacheKey, clips, new Date(now().getTime() + CACHE_MS));
      return clips;
    },
    picture: (url) => readPicture(url, fetch),
  };
}

export const PIXABAY_PROVIDER = "pixabay";
export const PIXABAY_DAILY_SEARCHES = 200;
/** The render downloads up to 120 MB a clip. */
const PIXABAY_MAX_BYTES = 100 * 1024 * 1024;

const PixabayFile = z.object({ url: z.string(), width: z.number(), height: z.number(), size: z.number(), thumbnail: z.string().nullish() });
const PixabayAnswer = z.object({
  hits: z.array(
    z.object({
      id: z.number(),
      pageURL: z.string(),
      tags: z.string(),
      name: z.string().nullish(),
      description: z.string().nullish(),
      duration: z.number(),
      isAiGenerated: z.boolean().nullish(),
      isLowQuality: z.boolean().nullish(),
      videos: z.object({ large: PixabayFile.nullish(), medium: PixabayFile.nullish(), small: PixabayFile.nullish() }),
    }),
  ),
});

/** Pixabay takes its key in the address only: errors here never carry the address. */
export function createPixabayFootage({ apiKey, db, fetch = globalThis.fetch, now = () => new Date() }: { apiKey: string; db: ContentDb; fetch?: Fetch; now?: () => Date }): FootageLibrary {
  return {
    async search(query) {
      const q = query.trim().toLowerCase();
      const cacheKey = `pixabay:film3:${q}`;
      const cached = await readCache<StockClip[]>(db, cacheKey, now());
      if (cached) return cached;
      await reserveDailyCall(db, { provider: PIXABAY_PROVIDER, endpoint: "video-search", limit: PIXABAY_DAILY_SEARCHES, now: now() });
      const res = await fetch(`https://pixabay.com/api/videos/?${new URLSearchParams({ key: apiKey, q, video_type: "film", safesearch: "true", per_page: "100" })}`, { redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => {
        throw new FootageError(503, "Pixabay cannot be reached");
      });
      // A refused key is a 400 there.
      if (!res.ok) throw new FootageError(res.status === 400 && /key/i.test(await res.text().catch(() => "")) ? 401 : res.status, `Pixabay search failed: HTTP ${res.status}`);
      const parsed = PixabayAnswer.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new FootageError(502, "Pixabay answered in an unknown format");
      const clips = parsed.data.hits.flatMap((h): StockClip[] => {
        const file = [h.videos.large, h.videos.medium].find((f) => f && f.size > 0 && f.size <= PIXABAY_MAX_BYTES && Math.min(f.width, f.height) >= 1000);
        // Full HD: a brand on a small label cannot be seen in the small one. Without a 4K file "large" is empty.
        const picture = h.videos.medium?.thumbnail || h.videos.large?.thumbnail || h.videos.small?.thumbnail || "";
        // An AI clip would need its own label; "real footage" is what these are for. isLowQuality is not looked at:
        // it only means "not one of the site's picks", and most household scenes carry it.
        if (!file || h.isAiGenerated || /\bai[- ]generated\b/i.test(h.tags) || !isStockVideoUrl(file.url) || !isPixabayPageUrl(h.pageURL) || !isStockPictureUrl(picture)) return [];
        const title = (h.description?.trim() || h.name?.trim() || h.tags).slice(0, 100);
        return [{ id: `p${h.id}`, page: h.pageURL, title, about: `${h.description ?? ""}, ${h.tags}`, durationSec: h.duration, link: file.url, picture }];
      });
      await writeCache(db, cacheKey, clips, new Date(now().getTime() + CACHE_MS));
      return clips;
    },
    picture: (url) => readPicture(url, fetch),
  };
}

export const PIXABAY_DAILY_PHOTO_SEARCHES = 200;
const PixabayPhotos = z.object({
  hits: z.array(z.object({ id: z.number(), pageURL: z.string(), type: z.string(), tags: z.string(), name: z.string().nullish(), description: z.string().nullish(), webformatURL: z.string(), largeImageURL: z.string(), imageWidth: z.number(), imageHeight: z.number(), isAiGenerated: z.boolean().nullish() })),
});

/** Real photos of the same site and key. Upright ones are asked for: they fill the vertical screen without much enlarging. */
export function createPixabayPhotos({ apiKey, db, fetch = globalThis.fetch, now = () => new Date() }: { apiKey: string; db: ContentDb; fetch?: Fetch; now?: () => Date }): FootageLibrary {
  return {
    async search(query) {
      const q = query.trim().toLowerCase();
      const cacheKey = `pixabay:photo2:${q}`;
      const cached = await readCache<StockClip[]>(db, cacheKey, now());
      if (cached) return cached;
      await reserveDailyCall(db, { provider: PIXABAY_PROVIDER, endpoint: "photo-search", limit: PIXABAY_DAILY_PHOTO_SEARCHES, now: now() });
      const res = await fetch(`https://pixabay.com/api/?${new URLSearchParams({ key: apiKey, q, image_type: "photo", safesearch: "true", per_page: "60" })}`, { redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => {
        throw new FootageError(503, "Pixabay cannot be reached");
      });
      if (!res.ok) throw new FootageError(res.status === 400 && /key/i.test(await res.text().catch(() => "")) ? 401 : res.status, `Pixabay photo search failed: HTTP ${res.status}`);
      const parsed = PixabayPhotos.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new FootageError(502, "Pixabay answered in an unknown format");
      const photos = parsed.data.hits.flatMap((h): StockClip[] => {
        if (h.type !== "photo" || h.isAiGenerated || /\bai[- ]generated\b/i.test(h.tags) || Math.min(h.imageWidth, h.imageHeight) < 1000 || !isPixabayPhotoUrl(h.largeImageURL) || !isPixabayPhotoPageUrl(h.pageURL) || !isStockPictureUrl(h.webformatURL)) return [];
        const title = (h.description?.trim() || h.name?.trim() || h.tags).slice(0, 100);
        return [{ id: `i${h.id}`, page: h.pageURL, title, about: `${h.description ?? ""}, ${h.tags}`, durationSec: 60, link: h.largeImageURL, picture: h.largeImageURL, photo: true }];
      });
      // Its addresses stop working after 24 hours: remembered for half of that.
      await writeCache(db, cacheKey, photos, new Date(now().getTime() + CACHE_MS / 2));
      return photos;
    },
    picture: (url) => readPicture(url, fetch),
  };
}

/** The site stumbled (5xx, no answer, garbage): the same question may well be answered a moment later. */
export const isPassingFootageError = (e: unknown) => {
  const err = e as { name?: string; status?: number } | null;
  return err?.name === "FootageError" ? (err.status ?? 0) >= 500 : err?.name === "TypeError" || err?.name === "TimeoutError";
};
const SEARCH_PAUSES_MS = [3_000, 10_000, 30_000];

/**
 * Several libraries as one: their answers in turns. One that stumbles is asked again after a pause (each time
 * a recorded call); one that is closed (limit, key) is left out; throws only when none answered.
 */
export function joinFootage(libraries: FootageLibrary[], { pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)) }: { pause?: (ms: number) => Promise<void> } = {}): FootageLibrary | null {
  if (libraries.length === 0) return null;
  const closed = new Map<FootageLibrary, unknown>();
  const problems: unknown[] = [];
  /** Down even after the pauses: the next searches ask once, so a long outage does not hold the render up. */
  const down = new Set<FootageLibrary>();
  const ask = async (l: FootageLibrary, query: string) => {
    for (const ms of down.has(l) ? [] : SEARCH_PAUSES_MS) {
      try {
        return await l.search(query);
      } catch (e) {
        if (!isPassingFootageError(e)) throw e;
        await pause(ms);
      }
    }
    try {
      const clips = await l.search(query);
      down.delete(l);
      return clips;
    } catch (e) {
      if (isPassingFootageError(e)) down.add(l);
      throw e;
    }
  };
  return {
    async search(query) {
      let failure: unknown = null;
      let answered = false;
      const lists = await Promise.all(
        libraries.map(async (l) => {
          if (closed.has(l)) {
            failure ??= closed.get(l);
            return [];
          }
          try {
            const clips = await ask(l, query);
            answered = true;
            return clips;
          } catch (e) {
            problems.push(e);
            // The one that may still answer the next search decides how serious the failure is.
            if (isFinal(e)) closed.set(l, e);
            else failure = e;
            failure ??= e;
            return [];
          }
        }),
      );
      if (!answered) throw closed.size === libraries.length ? closed.values().next().value : failure;
      return Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : []))).flat();
    },
    // Each checks the address itself; any of them reads both hosts.
    picture: (url) => libraries[0]!.picture(url),
    problems: () => problems,
  };
}

/** Tries per drawn scene: a picture with a person or without the scene's things is drawn once more. */
export const SCENE_PICTURE_TRIES = 2;

/**
 * A picture of the scene's things and place, for a scene no clip fits; null when the model does not get
 * it right. Throws when a picture could not be drawn or looked at (nothing unseen goes into a video).
 */
export async function drawScene({ draw, describe, shot }: { draw: (prompt: string) => Promise<Buffer>; describe: (picture: Buffer) => Promise<string>; shot: AdShot }): Promise<Buffer | null> {
  const prompt = scenePicturePrompt(shot);
  if (!isScenePicturePrompt(prompt)) return null;
  for (let i = 0; i < SCENE_PICTURE_TRIES; i++) {
    const picture = await draw(prompt);
    const seen = await describe(picture);
    if (!isUnsuitable(seen) && !showsLettering(seen) && !hasPeople(seen) && shownIn(shot, seen) > 0) return picture;
  }
  return null;
}

/** A used-up limit or a refused key will not change for the next scene. */
export const isFinal = (e: unknown) => (e as { name?: string }).name === "DailyLimitError" || [401, 403, 429].includes((e as { status?: number }).status ?? 0);

/** Clips and photos the chooser reads per scene. */
const CANDIDATES = 18;
const PHOTO_CANDIDATES = 10;
/** Between two pieces of one clip: they must not look like one cut. */
const PIECE_GAP_SEC = 0.4;

export interface FootageScene {
  /** The spoken line. */
  says: string;
  shot: AdShot;
  /** How long the scene stays on screen. */
  seconds: number;
}
/** A clip of our own library: a person has looked at it. */
export interface OwnClip {
  id: string;
  file: string;
  page: string;
  title: string;
  shows: string;
  durationSec: number;
  startSec: number;
}

/** A real photo for a scene: the worker copies it to R2, the render moves slowly over it. */
export interface PickedPhoto {
  id: string;
  photo: string;
  page: string;
  title: string;
}
export type PickedFootage = Footage | PickedPhoto;
export const isPickedPhoto = (f: PickedFootage | null): f is PickedPhoto => f !== null && "photo" in f;

/** One preview picture was looked at, so not much more of an online clip than that is trusted. */
const ONLINE_PIECES = 2;

/** Where a clip can still start: a piece of it no scene of this video shows yet, or null. */
function freePiece(taken: { from: number; to: number }[], { from, earliest = 0, durationSec, seconds }: { from: number; earliest?: number; durationSec: number; seconds: number }): number | null {
  const last = durationSec - seconds - 0.2;
  const free = (at: number) => at >= earliest && at <= last && taken.every((t) => at >= t.to + PIECE_GAP_SEC || at + seconds + PIECE_GAP_SEC <= t.from);
  const starts = [Math.min(from, last), ...taken.map((t) => t.to + PIECE_GAP_SEC), earliest];
  const at = starts.find(free);
  return at === undefined ? null : Math.round(at * 100) / 100;
}

/**
 * The clip (or, where no clip fits, the photo) of each scene, or null where nothing fits: the scene then shows
 * the product. Every scene is searched online first; `choose` then matches what was found, and our own library,
 * to the lines by meaning. Without it (or when it fails) the words must name everything the scene needs. What
 * was found online is used only after the vision model has looked at it: no child, no brand. A long clip may
 * serve several scenes, each with another piece of it. `onNote` hears of every scene left open because
 * something could not be asked. Throws only when nothing was found for that reason.
 */
export async function pickFootage({
  library,
  own = [],
  describe,
  choose = null,
  scenes,
  avoid = [],
  recent = [],
  taken = [],
  settle = true,
  onNote = () => {},
}: {
  library: FootageLibrary | null;
  own?: OwnClip[];
  /** What a picture shows, in plain words (free vision model); null = only our own library can be used. */
  describe: ((picture: Buffer) => Promise<string>) | null;
  choose?: ChooseFootage | null;
  scenes: FootageScene[];
  /** Not to use (`footageKey`): the operator asked for others. */
  avoid?: string[];
  /** Seen in other videos lately (`footageKey`): used again only where nothing else fits as well. */
  recent?: string[];
  /** Pieces of clips this video already shows. */
  taken?: { page: string; startSec: number; seconds: number }[];
  /** false: a better clip that cannot be checked now is waited for, not replaced by a lesser one of our own. */
  settle?: boolean;
  onNote?: (scene: number, e: unknown) => void;
}): Promise<(PickedFootage | null)[]> {
  const refused = new Set(avoid);
  const lately = new Set(recent);
  const pieces = new Map<string, { from: number; to: number }[]>();
  const take = (page: string, from: number, seconds: number) => pieces.set(footageKey(page), [...(pieces.get(footageKey(page)) ?? []), { from, to: from + seconds }]);
  for (const t of taken) take(t.page, t.startSec, t.seconds);
  const mine = own.filter((c) => !refused.has(footageKey(c.page))).sort((a, b) => Number(lately.has(footageKey(a.page))) - Number(lately.has(footageKey(b.page))));
  let failure: unknown = null;
  let closed: unknown = library && describe ? null : "off";

  const pools: { clip: StockClip; text: string }[][] = [];
  /** Scenes with something that could not be asked or looked at. */
  const missed = new Map<number, unknown>();
  for (const [i, { shot, seconds }] of scenes.entries()) {
    const found = new Map<string, { clip: StockClip; text: string; score: number }>();
    for (const query of shot.queries) {
      if (closed) {
        if (closed !== "off") missed.set(i, closed);
        break;
      }
      let clips: StockClip[];
      try {
        clips = await library!.search(query);
      } catch (e) {
        failure = e;
        missed.set(i, e);
        if (isFinal(e)) closed = e;
        continue;
      }
      clips.forEach((clip, order) => {
        const text = `${clip.title}. ${clip.about}`;
        const key = footageKey(clip.page);
        if (found.has(clip.id) || refused.has(key) || clip.durationSec < seconds + 0.2 || isUnsuitable(text)) return;
        found.set(clip.id, { clip, text, score: shownIn(shot, clip.title) * 2 + shownIn(shot, clip.about) - Math.min(order, 60) / 40 - (lately.has(key) ? 0.5 : 0) });
      });
    }
    const ranked = [...found.values()].sort((a, b) => b.score - a.score);
    // A clip moves by itself: photos come after the clips.
    pools.push([...ranked.filter((c) => !c.clip.photo).slice(0, CANDIDATES), ...ranked.filter((c) => c.clip.photo).slice(0, PHOTO_CANDIDATES)]);
  }

  let chosen: string[][] | null = null;
  const about = (page: string) => (lately.has(footageKey(page)) ? { usedLately: true as const } : {});
  const asLine = (s: FootageScene, pool: { clip: StockClip }[]) => ({
    says: s.says,
    picture: s.shot.picture,
    seconds: Math.round(s.seconds * 10) / 10,
    candidates: pool.map(({ clip }) => ({ id: clip.id, shows: clip.title, ...(clip.photo ? { photo: true as const } : { length: Math.round(clip.durationSec) }), ...about(clip.page) })),
  });
  const ownChoices = mine.map(({ id, shows, page, durationSec }) => ({ id, shows, length: Math.round(durationSec), ...about(page) }));
  if (choose && (mine.length || pools.some((p) => p.length))) {
    try {
      chosen = await choose(scenes.map((s, i) => asLine(s, pools[i]!)), ownChoices);
    } catch (e) {
      onNote(0, e);
    }
  }

  const out: (PickedFootage | null)[] = [];
  let blind: unknown = null;
  /** What was seen, so a clip offered for several lines is looked at once. */
  const looks = new Map<string, string>();
  const firstThatHolds = async (i: number, ids: string[]): Promise<PickedFootage | null> => {
    const { shot, seconds } = scenes[i]!;
    const byId = (id: string) => pools[i]!.find(({ clip }) => clip.id === id) ?? pools.flat().find(({ clip }) => clip.id === id);
    let found: PickedFootage | null = null;
    let checks = FOOTAGE_CHECKS;
    for (const id of ids) {
      const ownClip = mine.find((c) => c.id === id);
      if (ownClip) {
        const at = freePiece(pieces.get(footageKey(ownClip.page)) ?? [], { from: ownClip.startSec, earliest: ownClip.startSec, durationSec: ownClip.durationSec, seconds });
        if (at === null) continue;
        found = { id, file: ownClip.file, page: ownClip.page, title: ownClip.title, startSec: at };
        break;
      }
      const online = byId(id);
      if (!online) continue;
      const { clip, text } = online;
      const shown = pieces.get(footageKey(clip.page)) ?? [];
      const at = shown.length >= (clip.photo ? 1 : ONLINE_PIECES) ? null : clip.photo ? 0 : freePiece(shown, { from: clip.durationSec * 0.15, durationSec: clip.durationSec, seconds });
      if (at === null) continue;
      let seen = looks.get(id);
      if (seen === undefined) {
        if (blind) {
          missed.set(i, blind);
          if (!settle) break;
          continue;
        }
        if (checks-- <= 0) continue;
        try {
          seen = await describe!(await library!.picture(clip.picture));
          looks.set(id, seen);
        } catch (e) {
          failure = e;
          missed.set(i, e);
          if (isFinal(e)) blind = e;
          if (blind && !settle) break;
          continue;
        }
      }
      if (!answersLogo(seen) || isUnsuitable(seen) || showsLettering(seen)) continue;
      // By words alone, the picture itself must show at least one of the things too.
      if (!chosen && (!footageFits(shot, `${text}. ${seen}`) || shownIn(shot, seen) === 0)) continue;
      found = clip.photo ? { id, photo: clip.link, page: clip.page, title: clip.title } : { id, link: clip.link, page: clip.page, title: clip.title, startSec: at };
      break;
    }
    if (found) take(found.page, isPickedPhoto(found) ? 0 : found.startSec, seconds);
    return found;
  };
  for (const [i, { shot }] of scenes.entries()) out.push(await firstThatHolds(i, chosen?.[i] ?? [...pools[i]!.map(({ clip }) => clip.id), ...mine.filter((c) => !isUnsuitable(c.shows) && shownIn(shot, c.shows) === shot.show.length).map((c) => c.id)]));
  // Lines without a picture are asked about once more, more freely and with what was found for the other lines.
  // Not while a used-up limit is waited for: then the better answer is still to come.
  const usedUp = (e: unknown) => (e as { name?: string } | null)?.name === "DailyLimitError" || (e as { status?: number } | null)?.status === 429;
  const open = blind ? [] : out.flatMap((f, i) => (f || (!settle && usedUp(missed.get(i))) ? [] : [i]));
  if (chosen && choose && open.length) {
    // Refused pictures and used-up clips are not offered again; each line sees its own finds first.
    const left = ({ clip }: { clip: StockClip }) => {
      const times = pieces.get(footageKey(clip.page))?.length ?? 0;
      return times < (clip.photo ? 1 : ONLINE_PIECES) && (!looks.has(clip.id) || out.some((f) => f?.id === clip.id));
    };
    const offer = (i: number) => [...new Map([...pools[i]!, ...pools.flat()].map((c) => [c.clip.id, c])).values()].filter((c) => left(c) && (c.clip.photo || c.clip.durationSec >= scenes[i]!.seconds + 0.2)).slice(0, SECOND_CANDIDATES);
    try {
      const again = await choose(open.map((i) => asLine(scenes[i]!, offer(i))), ownChoices, { second: true });
      for (const [n, i] of open.entries()) out[i] = await firstThatHolds(i, again[n] ?? []);
    } catch (e) {
      // The video is complete without it: nothing to wait for.
      console.warn(`[footage] second look: ${e instanceof Error ? e.name : "failed"}`);
    }
  }
  for (const [i, e] of missed) if (!out[i]) onNote(i, e);
  if (failure && out.every((f) => f === null)) throw failure;
  return out;
}

/** The chosen photo itself, in memory; the caller keeps it for the one video. */
export async function readStockPhoto(url: string, fetch: Fetch = globalThis.fetch, pause?: (ms: number) => Promise<void>): Promise<Buffer> {
  if (!isPixabayPhotoUrl(url)) throw new FootageError(400, "not a Pixabay photo");
  return readPicture(url, fetch, pause);
}
