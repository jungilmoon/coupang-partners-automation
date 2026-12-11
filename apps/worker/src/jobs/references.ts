// Step 10: reference analysis jobs. Run only when an admin asks (no cron). YouTube Data API for
// search/metadata, Gemini for the structure analysis from the URL. No video data is downloaded.
import {
  getReference,
  insertSearchReferences,
  markReferenceAnalyzed,
  markReferenceFailed,
  saveReferenceMetadata,
  type ContentDb,
} from "@repo/content";
import { describeReferenceError, type ReferenceAnalyzer, type YoutubeClient } from "@repo/video";
import { sanitizeError } from "../sanitize";
import type { JobDetail } from "./types";

export interface ReferenceDeps {
  db: ContentDb;
  now: () => Date;
  youtube: YoutubeClient;
  analyzer: ReferenceAnalyzer;
}

/** Videos kept per keyword search. */
export const SEARCH_PICK = 5;
/** Our videos are at most 60s, so searched references are too. */
export const MAX_SEARCH_SEC = 60;
/** Pasted URLs may be longer Shorts (up to 3 minutes); longer videos cost too much to analyze. */
export const MAX_MANUAL_SEC = 180;

/** Analyzes one stored reference; failures are recorded on the row. Returns the error or null. */
async function analyzeOne(deps: ReferenceDeps, id: number, videoId: string): Promise<string | null> {
  try {
    const analysis = await deps.analyzer.analyze(videoId);
    await markReferenceAnalyzed(deps.db, id, { analysis, model: deps.analyzer.model, now: deps.now() });
    return null;
  } catch (e) {
    const error = sanitizeError(describeReferenceError(e));
    await markReferenceFailed(deps.db, id, error);
    return error;
  }
}

export async function runReferenceSearch(deps: ReferenceDeps, { keyword }: { keyword: string }): Promise<JobDetail> {
  const { db } = deps;
  const videos = await deps.youtube.searchShorts(keyword);
  const candidates = videos
    .filter((v) => v.durationSec > 0 && v.durationSec <= MAX_SEARCH_SEC)
    .sort((a, b) => b.viewCount - a.viewCount);

  // Insert in view order until SEARCH_PICK new rows exist (already stored videos are skipped).
  const added: { id: number; videoId: string }[] = [];
  for (const v of candidates) {
    if (added.length >= SEARCH_PICK) break;
    const [id] = await insertSearchReferences(db, { keyword, videos: [v], now: deps.now() });
    if (id !== undefined) added.push({ id, videoId: v.videoId });
  }

  let analyzed = 0;
  const errors: string[] = [];
  for (const { id, videoId } of added) {
    const error = await analyzeOne(deps, id, videoId);
    if (error === null) analyzed++;
    else errors.push(error);
  }
  if (added.length > 0 && analyzed === 0) {
    throw new Error(`레퍼런스 분석이 모두 실패했습니다: ${errors[0]}`);
  }
  return { found: videos.length, added: added.length, analyzed, failed: errors.length };
}

export async function runReferenceAnalyze(deps: ReferenceDeps, { referenceId }: { referenceId: number }): Promise<JobDetail> {
  const { db } = deps;
  const row = await getReference(db, referenceId);
  if (!row) throw new Error(`reference ${referenceId} not found`);

  let durationSec = row.durationSec;
  if (row.metadataFetchedAt === null) {
    const [meta] = await deps.youtube.getVideos([row.youtubeVideoId]);
    if (!meta) {
      const error = "유튜브에서 영상을 찾을 수 없습니다(비공개·삭제된 영상일 수 있음).";
      await markReferenceFailed(db, referenceId, error);
      throw new Error(error);
    }
    await saveReferenceMetadata(db, referenceId, meta, deps.now());
    durationSec = meta.durationSec;
  }
  if (durationSec !== null && durationSec > MAX_MANUAL_SEC) {
    const error = `영상이 3분(${MAX_MANUAL_SEC}초)보다 길어 분석하지 않습니다(${durationSec}초).`;
    await markReferenceFailed(db, referenceId, error);
    throw new Error(error);
  }

  const error = await analyzeOne(deps, referenceId, row.youtubeVideoId);
  if (error !== null) throw new Error(`레퍼런스 분석 실패: ${error}`);
  return { analyzed: 1 };
}
