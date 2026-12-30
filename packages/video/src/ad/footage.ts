// Real footage for the ad-style videos: the Pixabay and Coverr APIs, free and licensed for ads (2026-12-31;
// Pexels has stopped giving out keys). Only the official APIs are used, cached for 24 hours and recorded in api_usage
// before it is sent. The worker keeps addresses only; GitHub Actions downloads the chosen clips for one
// render. Docs: https://api.coverr.co/docs/videos/ · Licence: https://coverr.co/license
// https://pixabay.com/api/docs/#api_search_videos · Licence: https://pixabay.com/service/license-summary/
import {
  footageFits,
  footageKey,
  isPixabayPageUrl,
  isStockPageUrl,
  isStockPictureUrl,
  isStockVideoUrl,
  isScenePicturePrompt,
  answersLogo,
  isUnsuitable,
  hasPeople,
  saysAsian,
  scenePicturePrompt,
  shownIn,
  showsSomeone,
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

async function readPicture(url: string, fetch: Fetch): Promise<Buffer> {
  if (!isStockPictureUrl(url)) throw new FootageError(400, "not a stock preview picture");
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  // Never the CDN's own status: one closed picture says nothing about the key or the other clips.
  const body = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  if (!body?.length || body.length > MAX_PICTURE_BYTES) throw new FootageError(502, "the preview picture cannot be read");
  return body;
}

export function createCoverrFootage({ apiKey, db, fetch = globalThis.fetch, now = () => new Date() }: { apiKey: string; db: ContentDb; fetch?: Fetch; now?: () => Date }): FootageLibrary {
  return {
    async search(query) {
      const q = query.trim().toLowerCase();
      const cacheKey = `coverr:real:${q}`;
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
        return [{ id: v.id, page, title: v.title.trim().slice(0, 100), about: [v.description ?? "", ...(v.tags ?? [])].join(", "), durationSec: v.duration, link, picture: v.thumbnail }];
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
      const cacheKey = `pixabay:film:${q}`;
      const cached = await readCache<StockClip[]>(db, cacheKey, now());
      if (cached) return cached;
      await reserveDailyCall(db, { provider: PIXABAY_PROVIDER, endpoint: "video-search", limit: PIXABAY_DAILY_SEARCHES, now: now() });
      const res = await fetch(`https://pixabay.com/api/videos/?${new URLSearchParams({ key: apiKey, q, video_type: "film", safesearch: "true", per_page: "50" })}`, { redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => {
        throw new FootageError(503, "Pixabay cannot be reached");
      });
      // A refused key is a 400 there.
      if (!res.ok) throw new FootageError(res.status === 400 && /key/i.test(await res.text().catch(() => "")) ? 401 : res.status, `Pixabay search failed: HTTP ${res.status}`);
      const parsed = PixabayAnswer.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new FootageError(502, "Pixabay answered in an unknown format");
      const clips = parsed.data.hits.flatMap((h): StockClip[] => {
        const file = [h.videos.large, h.videos.medium].find((f) => f && f.size > 0 && f.size <= PIXABAY_MAX_BYTES && Math.min(f.width, f.height) >= 1000);
        const picture = h.videos.small?.thumbnail ?? h.videos.medium?.thumbnail ?? "";
        // An AI clip would need its own label; "real footage" is what these are for.
        if (!file || h.isAiGenerated || h.isLowQuality || /\bai[- ]generated\b/i.test(h.tags) || !isStockVideoUrl(file.url) || !isPixabayPageUrl(h.pageURL) || !isStockPictureUrl(picture)) return [];
        const title = (h.description?.trim() || h.name?.trim() || h.tags).slice(0, 100);
        return [{ id: `p${h.id}`, page: h.pageURL, title, about: `${h.description ?? ""}, ${h.tags}`, durationSec: h.duration, link: file.url, picture }];
      });
      await writeCache(db, cacheKey, clips, new Date(now().getTime() + CACHE_MS));
      return clips;
    },
    picture: (url) => readPicture(url, fetch),
  };
}

/** Several libraries as one: their answers in turns. One that is closed (limit, key) is left out; throws only when none answered. */
export function joinFootage(libraries: FootageLibrary[]): FootageLibrary | null {
  if (libraries.length === 0) return null;
  const closed = new Map<FootageLibrary, unknown>();
  const problems: unknown[] = [];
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
            const clips = await l.search(query);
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
    if (!isUnsuitable(seen) && !hasPeople(seen) && shownIn(shot, seen) > 0) return picture;
  }
  return null;
}

/** A used-up limit or a refused key will not change for the next scene. */
export const isFinal = (e: unknown) => (e as { name?: string }).name === "DailyLimitError" || [401, 403, 429].includes((e as { status?: number }).status ?? 0);

/** Clips the chooser reads per scene. */
const CANDIDATES = 14;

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

/**
 * The clip of each scene, or null where nothing fits (the scene then shows the product, or is drawn:
 * AD_DRAW_SCENES). Every scene is searched online first; `choose` then matches the clips found, and our own
 * library, to the lines by meaning. Without it (or when it fails) a clip must name everything the scene
 * needs. A clip found online is used only after the vision model has looked at it: no person beyond a pair
 * of hands, no child, no logo. Throws only when nothing was found because something could not be asked.
 */
export async function pickFootage({
  library,
  own = [],
  describe,
  choose = null,
  scenes,
  avoid = [],
  onNote = () => {},
}: {
  library: FootageLibrary | null;
  own?: OwnClip[];
  /** What a picture shows, in plain words (free vision model); null = only our own library can be used. */
  describe: ((picture: Buffer) => Promise<string>) | null;
  choose?: ChooseFootage | null;
  scenes: FootageScene[];
  /** Clips not to use (`footageKey`): seen lately, or refused by the operator. */
  avoid?: string[];
  onNote?: (scene: number, e: unknown) => void;
}): Promise<(Footage | null)[]> {
  const used = new Set(avoid);
  const mine = own.filter((c) => !used.has(footageKey(c.page)));
  let failure: unknown = null;
  let closed = !library || !describe;

  const pools: { clip: StockClip; text: string; people: boolean }[][] = [];
  for (const [i, { shot, seconds }] of scenes.entries()) {
    const found = new Map<string, { clip: StockClip; text: string; people: boolean; score: number }>();
    for (const query of shot.queries) {
      if (closed) break;
      let clips: StockClip[];
      try {
        clips = await library!.search(query);
      } catch (e) {
        failure = e;
        onNote(i, e);
        closed = isFinal(e);
        continue;
      }
      clips.forEach((clip, order) => {
        const text = `${clip.title}. ${clip.about}`;
        const people = saysAsian(text);
        if (found.has(clip.id) || used.has(footageKey(clip.page)) || clip.durationSec < seconds + 0.2 || isUnsuitable(text) || (!people && showsSomeone(text))) return;
        found.set(clip.id, { clip, text, people, score: shownIn(shot, clip.title) * 2 + shownIn(shot, clip.about) - order / 10 });
      });
    }
    pools.push([...found.values()].sort((a, b) => b.score - a.score).slice(0, CANDIDATES));
  }

  let chosen: string[][] | null = null;
  if (choose && (mine.length || pools.some((p) => p.length))) {
    try {
      chosen = await choose(
        scenes.map((s, i) => ({ says: s.says, picture: s.shot.picture, candidates: pools[i]!.map(({ clip }) => ({ id: clip.id, shows: clip.title })) })),
        mine.map(({ id, shows }) => ({ id, shows })),
      );
    } catch (e) {
      onNote(0, e);
    }
  }

  const out: (Footage | null)[] = [];
  let blind = false;
  for (const [i, { shot, seconds }] of scenes.entries()) {
    const ids = chosen?.[i] ?? [...pools[i]!.map(({ clip }) => clip.id), ...mine.filter((c) => !isUnsuitable(c.shows) && shownIn(shot, c.shows) === shot.show.length).map((c) => c.id)];
    let found: Footage | null = null;
    let checks = FOOTAGE_CHECKS;
    for (const id of ids) {
      const ownClip = mine.find((c) => c.id === id);
      if (ownClip) {
        if (used.has(footageKey(ownClip.page))) continue;
        if (ownClip.durationSec - ownClip.startSec < seconds + 0.2) continue;
        found = { id, file: ownClip.file, page: ownClip.page, title: ownClip.title, startSec: ownClip.startSec };
        break;
      }
      const online = pools[i]!.find(({ clip }) => clip.id === id);
      if (!online || used.has(footageKey(online.clip.page)) || blind || checks-- <= 0) continue;
      const { clip, text, people } = online;
      let seen: string;
      try {
        seen = await describe!(await library!.picture(clip.picture));
      } catch (e) {
        failure = e;
        onNote(i, e);
        blind = isFinal(e);
        continue;
      }
      if (!answersLogo(seen) || isUnsuitable(seen) || (!people && showsSomeone(seen))) continue;
      // By words alone, the picture itself must show at least one of the things too.
      if (!chosen && (!footageFits(shot, `${text}. ${seen}`, { people }) || shownIn(shot, seen) === 0)) continue;
      const start = Math.max(0, Math.min(clip.durationSec * 0.15, clip.durationSec - seconds - 0.2));
      found = { id, link: clip.link, page: clip.page, title: clip.title, startSec: Math.round(start * 100) / 100 };
      break;
    }
    if (found) used.add(footageKey(found.page));
    out.push(found);
  }
  if (failure && out.every((f) => f === null)) throw failure;
  return out;
}
