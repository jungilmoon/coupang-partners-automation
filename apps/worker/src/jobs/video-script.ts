// Step 11: published guide → short-form script, stored in `videos` with a landing code.
// Default (free, 2026-12-17): assembled from the guide's own text without an LLM call.
// VIDEO_SCRIPT_MODE=llm switches to the Claude script writer. Runs only when an admin asks.
import {
  ASSEMBLED_SCRIPT_MODEL,
  assembleVideoScript,
  loadVideoScriptInput,
  markVideoFailed,
  saveVideoScript,
  type ContentDb,
  type LlmClient,
} from "@repo/content";
import { generateVideoScript } from "@repo/video";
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
}

export async function runGenerateVideoScript(deps: VideoDeps, { postId }: { postId: number }): Promise<JobDetail> {
  const { db } = deps;
  const input = await loadVideoScriptInput(db, postId);
  if (!input) throw new Error(`글 #${postId}은 발행된 글이 아니라 영상 대본을 만들 수 없습니다.`);
  try {
    const { script, model } =
      deps.scriptMode === "llm"
        ? await generateVideoScript({ llm: deps.llm, input })
        : { script: assembleVideoScript(input), model: ASSEMBLED_SCRIPT_MODEL };
    const { videoId } = await saveVideoScript(db, { postId, script, model, now: deps.now() });
    await deps.revalidate?.();
    return { videoId, scenes: script.scenes.length };
  } catch (e) {
    if (await markVideoFailed(db, postId, sanitizeError(e))) await deps.revalidate?.();
    throw e;
  }
}
