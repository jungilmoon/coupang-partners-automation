// Step 11: published guide → short-form script, stored in `videos` with a landing code.
// Ad styles (2026-12-29, the default setting): the product with the best photo is picked and Claude
// writes one short story about it with the shot list, then about the next product if that is refused. A video
// never fails for want of a script or a photo (2027-01-01): the last resorts are a ready-made script and a
// screen with the product's name. A post the automation is working on first waits for a better answer.
// Classic style: assembled from the guide's own text without an LLM call (VIDEO_SCRIPT_MODE=llm uses
// the plain Claude writer instead).
import {
  ASSEMBLED_SCRIPT_MODEL,
  assembleVideoScript,
  isAdStyle,
  VideoScriptError,
  hasOpenVideoTask,
  listAdPhotoCandidates,
  loadVideoScriptInput,
  markVideoFailed,
  recentVideoNarrations,
  rejectVideoTask,
  updateVideoTask,
  saveVideoScript,
  type ContentDb,
  type LlmClient,
  type VideoScript,
  type VideoScriptInput,
  type VideoStyle,
} from "@repo/content";
import { getVideoStyleSetting, schema } from "@repo/db";
import { generateAdScript, backupAdScript, generateVideoScript, rankAdProducts, shortName } from "@repo/video";
import { asc, eq } from "drizzle-orm";
import { sanitizeError } from "../sanitize";
import { videoLabel } from "./shared";
import type { JobDetail } from "./types";

export type VideoScriptMode = "assemble" | "llm";

/** Only an exact "llm" turns on the paid LLM writer; anything else stays free. */
export function videoScriptMode(env: Record<string, string | undefined>): VideoScriptMode {
  return env.VIDEO_SCRIPT_MODE === "llm" ? "llm" : "assemble";
}

export interface VideoDeps {
  db: ContentDb;
  llm: LlmClient;
  now: () => Date;
  /** Drops the public-site cache (/v and /links read the videos table through it). */
  revalidate?: () => Promise<void>;
  /** Default "assemble" (no LLM call). */
  scriptMode?: VideoScriptMode;
  notify?: (title: string, detail: string) => Promise<void>;
  /** Queues a new look-up of the post's product photos (the Coupang queue does it). */
  refreshPhotos?: (postId: number) => Promise<void>;
  /** Reads the Coupang product photos (memory only) to pick the ad's product. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export async function runGenerateVideoScript(deps: VideoDeps, { postId, style, backup = false, daily = false }: { postId: number; style?: VideoStyle; backup?: boolean; daily?: boolean }): Promise<JobDetail> {
  const { db } = deps;
  const input = await loadVideoScriptInput(db, postId);
  if (!input) throw new Error(`${await videoLabel(db, { postId })}: 발행된 글이 아니라 영상 대본을 만들 수 없습니다.`);
  try {
    const use = style ?? (await getVideoStyleSetting(db));
    let made: { script: VideoScript; model: string } | null = null;
    if (isAdStyle(use)) {
      // Never the old look (operator decision 2026-12-31).
      made = await makeAdScript(deps, { postId, input, backup, daily });
    }
    made ??=
      deps.scriptMode === "llm"
        ? await generateVideoScript({ llm: deps.llm, input })
        : { script: assembleVideoScript(input), model: ASSEMBLED_SCRIPT_MODEL };
    const { script, model } = made;
    const { videoId } = await saveVideoScript(db, { postId, script, model, now: deps.now(), style: use });
    await deps.revalidate?.();
    return { videoId, scenes: script.scenes.length };
  } catch (e) {
    if (await markVideoFailed(db, postId, sanitizeError(e))) await deps.revalidate?.();
    throw e;
  }
}

/** Started by the day's list there is a next run in 30 minutes, so the better answer is waited for; otherwise every fallback is used at once. */
async function makeAdScript(deps: VideoDeps, { postId, input, backup, daily }: { postId: number; input: VideoScriptInput; backup: boolean; daily: boolean }): Promise<{ script: VideoScript; model: string }> {
  const { db } = deps;
  const fetch = deps.fetch ?? globalThis.fetch;
  const task = await hasOpenVideoTask(db, { postId });
  const last = backup || !daily || !task;
  const tell = async (detail: string) => deps.notify?.("영상에 예비 방법을 썼습니다", `${await videoLabel(db, { postId })}: ${detail}`).catch(() => undefined);

  let ranked = await rankAdProducts(await listAdPhotoCandidates(db, postId), fetch);
  if (ranked.length === 0) {
    if (!last && task.rejects < PHOTO_REJECTS) {
      await rejectVideoTask(db, postId);
      await deps.refreshPhotos?.(postId);
      throw new Error("상품 사진을 받지 못했습니다. 사진 주소를 다시 찾고 30분 뒤 다시 합니다.");
    }
    ranked = await rankAdProducts(await listAdPhotoCandidates(db, postId), fetch);
  }
  // No photo at all: the video shows the product's name instead.
  const ids = ranked.length ? ranked.map((r) => r.productId) : await productsByRank(db, postId);
  if (ids.length === 0) throw new Error("글에 연결된 상품이 없습니다.");
  const noPhoto = ranked.length === 0;

  const made = async () => {
    if (backup) return null;
    let refused: unknown;
    for (const productId of ids.slice(0, 2)) {
      try {
        return await generateAdScript({ llm: deps.llm, input, productId });
      } catch (e) {
        refused = e;
        // Claude did not answer: another product would not help.
        if (!(e instanceof VideoScriptError)) break;
      }
    }
    if (last) {
      console.warn(`[worker] script of post ${postId}: ready-made script (${sanitizeError(refused)})`);
      return null;
    }
    if (refused instanceof VideoScriptError) await rejectVideoTask(db, postId);
    throw refused;
  };
  let result = await made();
  if (!result) {
    const product = input.products.find((p) => p.productId === ids[0])!;
    const recent = (await recentVideoNarrations(db, { excludeVideoId: 0, now: deps.now() })).map((r) => r.text);
    result = backupAdScript({ input, productId: ids[0]!, name: shortName(input, product), recent });
    await tell("Claude 대본을 쓰지 못해 미리 써 둔 대본으로 만듭니다.");
  }
  if (noPhoto) {
    if (task) await updateVideoTask(db, postId, { note: "상품 사진 없이 이름으로 표시" });
    await tell("받을 수 있는 상품 사진이 없어 상품 이름을 크게 보여 줍니다.");
  }
  return result;
}

/** The guide's order, products whose seller asked not to be shown last: one of those is only named when there is nothing else. */
async function productsByRank(db: ContentDb, postId: number): Promise<number[]> {
  const p = schema.products;
  const rows = await db
    .select({ id: p.id })
    .from(schema.postProducts)
    .innerJoin(p, eq(p.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(p.videoImageOptOut), asc(schema.postProducts.rank));
  return rows.map((r) => r.id);
}

/** After so many runs without a readable photo the name is shown instead. */
const PHOTO_REJECTS = 2;
