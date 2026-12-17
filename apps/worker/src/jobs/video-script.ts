// Step 11-1: published guide → short-form script (LLM), stored in `videos` with a landing code.
// Runs only when an admin asks; TTS (11-2) and rendering on GitHub Actions (11-3) come later.
import { loadVideoScriptInput, markVideoFailed, saveVideoScript, type ContentDb, type LlmClient } from "@repo/content";
import { generateVideoScript } from "@repo/video";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface VideoDeps {
  db: ContentDb;
  llm: LlmClient;
  now: () => Date;
  /** Drops the public-site cache (/v and /links read the videos table through it). */
  revalidate?: () => Promise<void>;
}

export async function runGenerateVideoScript(deps: VideoDeps, { postId }: { postId: number }): Promise<JobDetail> {
  const { db } = deps;
  const input = await loadVideoScriptInput(db, postId);
  if (!input) throw new Error(`글 #${postId}은 발행된 글이 아니라 영상 대본을 만들 수 없습니다.`);
  try {
    const { script, model } = await generateVideoScript({ llm: deps.llm, input });
    const { videoId } = await saveVideoScript(db, { postId, script, model, now: deps.now() });
    await deps.revalidate?.();
    return { videoId, scenes: script.scenes.length };
  } catch (e) {
    if (await markVideoFailed(db, postId, sanitizeError(e))) await deps.revalidate?.();
    throw e;
  }
}
