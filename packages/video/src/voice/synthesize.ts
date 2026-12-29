// Step 11-2: one TTS call per scene, joined with short pauses into one WAV, with exact timings
// (from the PCM length) for captions. Calls are counted in api_usage BEFORE they are sent and are
// capped per KST day and month to stay inside Google's free tier.
import {
  AD_HERO_SCENE,
  AD_OUTRO_TEXT,
  AD_USE_MS,
  TTS_DAILY_CALL_LIMIT,
  TTS_MONTHLY_CALL_LIMIT,
  TTS_PROVIDER,
  ttsUsage,
  type ContentDb,
  type VideoScript,
  type VideoVoice,
} from "@repo/content";
import { apiUsage } from "@repo/db";
import { DailyLimitError } from "../references/usage";
import type { Tts } from "./google-tts";
import { buildWav, pcmDurationMs, silence } from "./wav";

export const SCENE_PAUSE_MS = 300;
/** The longest pause after the use scene: QA counts a second of silence as a fault, and the voice itself fades out slowly. */
export const AD_USE_PAUSE_MAX_MS = 700;

export class MonthlyLimitError extends Error {
  constructor(
    readonly provider: string,
    readonly limit: number,
  ) {
    super(`${provider} monthly limit reached (${limit} per KST month)`);
    this.name = "MonthlyLimitError";
  }
}

export async function synthesizeVoice({
  db,
  tts,
  script,
  now,
}: {
  db: ContentDb;
  tts: Tts;
  script: VideoScript;
  now: Date;
}): Promise<{ wav: Buffer; voice: VideoVoice }> {
  const needed = script.scenes.length + (script.ad ? 1 : 0);
  const used = await ttsUsage(db, now);
  if (used.today + needed > TTS_DAILY_CALL_LIMIT) throw new DailyLimitError(TTS_PROVIDER, TTS_DAILY_CALL_LIMIT);
  if (used.month + needed > TTS_MONTHLY_CALL_LIMIT) throw new MonthlyLimitError(TTS_PROVIDER, TTS_MONTHLY_CALL_LIMIT);

  const speak = async (text: string) => {
    await db.insert(apiUsage).values({ provider: TTS_PROVIDER, endpoint: "synthesize", status: "sent", calledAt: now });
    return tts.synthesize(text);
  };
  const parts: Buffer[] = [];
  const scenes: VideoVoice["scenes"] = [];
  let cursor = 0;
  for (const [index, scene] of script.scenes.entries()) {
    if (index > 0) {
      const before = scenes[index - 1]!;
      const isUse = script.ad !== undefined && before.index === AD_HERO_SCENE;
      const pause = isUse ? Math.min(AD_USE_PAUSE_MAX_MS, Math.max(SCENE_PAUSE_MS, AD_USE_MS - before.durationMs)) : SCENE_PAUSE_MS;
      parts.push(silence(pause, tts.sampleRate));
      cursor += pause;
    }
    const pcm = await speak(scene.narration);
    const durationMs = pcmDurationMs(pcm, tts.sampleRate);
    parts.push(pcm);
    scenes.push({ index, startMs: cursor, durationMs });
    cursor += durationMs;
  }
  const totalMs = cursor;
  let outro: VideoVoice["outro"];
  if (script.ad) {
    // An ad shows one product: the fixed closing line sends viewers to the comparison.
    const pcm = await speak(AD_OUTRO_TEXT);
    parts.push(silence(SCENE_PAUSE_MS, tts.sampleRate), pcm);
    outro = { startMs: totalMs + SCENE_PAUSE_MS, durationMs: pcmDurationMs(pcm, tts.sampleRate) };
  }
  return {
    wav: buildWav(Buffer.concat(parts), tts.sampleRate),
    voice: { voice: tts.voice, sampleRate: tts.sampleRate, totalMs, scenes, ...(outro ? { outro } : {}) },
  };
}
