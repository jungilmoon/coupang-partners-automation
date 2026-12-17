// Step 11-2: script → narration (Google Cloud TTS free tier, one call per scene) → one WAV in R2,
// with per-scene timing stored on the video for captions. Runs only when an admin asks.
import { getVideoForVoice, saveVideoVoice, setVideoError, videoVoiceKey, type ContentDb } from "@repo/content";
import { synthesizeVoice, type ObjectStorage, type Tts } from "@repo/video";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface VoiceDeps {
  db: ContentDb;
  tts: Tts;
  storage: ObjectStorage;
  now: () => Date;
}

/** Korean reason shown on the video row, in jobs and in alerts. */
export function describeVoiceError(e: unknown): string {
  const err = e as { name?: string; status?: number; message?: string };
  switch (err?.name) {
    case "DailyLimitError":
      return "오늘 음성 생성 한도를 다 썼습니다(무료 한도 보호). 내일(KST) 다시 만드세요.";
    case "MonthlyLimitError":
      return "이번 달 음성 생성 한도를 다 썼습니다(무료 한도 보호). 다음 달에 다시 만드세요.";
    case "GoogleTtsError":
      return err.status === 403 || err.status === 401
        ? "Google TTS가 키를 거부했습니다. API 키와 Text-to-Speech API 사용 설정을 확인하세요."
        : err.status === 429
          ? "Google TTS 호출이 너무 많다고 거부됐습니다. 잠시 뒤 다시 시도하세요."
          : `Google TTS 오류입니다: ${sanitizeError(e)}`;
    case "VideoStateError":
      return err.message ?? "영상 상태가 맞지 않습니다.";
  }
  if (/R2 upload failed/.test(err?.message ?? "")) return `음성 파일 저장(R2)에 실패했습니다: ${sanitizeError(e)}`;
  return sanitizeError(e);
}

export async function runGenerateVideoVoice(deps: VoiceDeps, { videoId }: { videoId: number }): Promise<JobDetail> {
  const { db } = deps;
  const video = await getVideoForVoice(db, videoId);
  if (!video) throw new Error(`영상 #${videoId}을 찾을 수 없습니다.`);
  if (video.status !== "script") throw new Error("대본 단계의 영상만 음성을 새로 만들 수 있습니다.");
  if (!video.script) throw new Error("영상에 대본이 없습니다. 대본부터 만드세요.");
  try {
    const now = deps.now();
    const { wav, voice } = await synthesizeVoice({ db, tts: deps.tts, script: video.script, now });
    const key = videoVoiceKey(video);
    await deps.storage.put(key, wav, "audio/wav");
    await saveVideoVoice(db, { videoId, key, voice, now });
    return { videoId, scenes: voice.scenes.length, durationSec: Math.ceil(voice.totalMs / 1000) };
  } catch (e) {
    await setVideoError(db, videoId, describeVoiceError(e));
    throw e;
  }
}
