// Step 11: published guide → short-form script, stored in `videos` with a landing code.
// Ad styles (2026-12-29, the default setting): the product with the best photo is picked and Claude
// writes one short story about it with the shot list; when that fails the video falls back to the classic look and the operator is told.
// Classic style: assembled from the guide's own text without an LLM call (VIDEO_SCRIPT_MODE=llm uses
// the plain Claude writer instead).
import {
  ASSEMBLED_SCRIPT_MODEL,
  assembleVideoScript,
  isAdStyle,
  listAdPhotoCandidates,
  loadVideoScriptInput,
  markVideoFailed,
  saveVideoScript,
  type ContentDb,
  type LlmClient,
  type VideoScript,
  type VideoStyle,
} from "@repo/content";
import { getVideoStyleSetting } from "@repo/db";
import { generateAdScript, generateVideoScript, pickAdProduct } from "@repo/video";
import { sanitizeError } from "../sanitize";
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
  /** Reads the Coupang product photos (memory only) to pick the ad's product. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export async function runGenerateVideoScript(deps: VideoDeps, { postId, style }: { postId: number; style?: VideoStyle }): Promise<JobDetail> {
  const { db } = deps;
  const input = await loadVideoScriptInput(db, postId);
  if (!input) throw new Error(`글 #${postId}은 발행된 글이 아니라 영상 대본을 만들 수 없습니다.`);
  try {
    let use = style ?? (await getVideoStyleSetting(db));
    let made: { script: VideoScript; model: string } | null = null;
    let adFailure: string | null = null;
    if (isAdStyle(use)) {
      try {
        const picked = await pickAdProduct(await listAdPhotoCandidates(db, postId), deps.fetch ?? globalThis.fetch);
        if (!picked) throw new Error("광고에 쓸 수 있는 상품 사진이 없습니다.");
        made = await generateAdScript({ llm: deps.llm, input, productId: picked.productId });
      } catch (e) {
        adFailure = sanitizeError(e);
        use = "classic";
        console.warn(`[worker] ad script for post ${postId} failed, using the classic look (${adFailure})`);
      }
    }
    made ??=
      deps.scriptMode === "llm"
        ? await generateVideoScript({ llm: deps.llm, input })
        : { script: assembleVideoScript(input), model: ASSEMBLED_SCRIPT_MODEL };
    const { script, model } = made;
    const { videoId } = await saveVideoScript(db, { postId, script, model, now: deps.now(), style: use });
    if (adFailure) {
      await deps.notify?.("광고형 대본 실패", `"${input.post.title}" 영상은 기존 방식으로 만듭니다. 이유: ${adFailure}`).catch(() => undefined);
    }
    await deps.revalidate?.();
    return { videoId, scenes: script.scenes.length, ...(adFailure ? { adFallback: 1 } : {}) };
  } catch (e) {
    if (await markVideoFailed(db, postId, sanitizeError(e))) await deps.revalidate?.();
    throw e;
  }
}
