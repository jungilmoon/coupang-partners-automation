// Step 13-1: uploads a finished video to the connected YouTube channel (private in test mode).
// The admin creates the social_posts row (title and description from buildYoutubeText); this job
// fills in the result. Calls are recorded in api_usage first and capped per KST day.
import {
  DISCLOSURE_TEXT,
  buildYoutubeComment,
  getSocialAccount,
  getSocialPostForUpload,
  markVideoDistributed,
  updateSocialPost,
  videoRenderKeys,
  type ContentDb,
  hasPublishedSocialPost,
} from "@repo/content";
import { describeYoutubeError, recordCall, reserveDailyCall, type ObjectStorage, type YoutubeUploader } from "@repo/video";
import { sanitizeError } from "../sanitize";
import { videoLabel } from "./shared";
import type { JobDetail } from "./types";

/** YouTube's default is 100 uploads a day per project; we stay far below. */
export const YOUTUBE_DAILY_UPLOADS = 10;

export interface YoutubeUploadDeps {
  db: ContentDb;
  now: () => Date;
  storage: ObjectStorage;
  /** Builds the client from the channel's refresh token. */
  youtube: (refreshToken: string) => YoutubeUploader;
  key: Buffer;
  /** Telegram note when a video goes public (optional). */
  notify?: (title: string, detail: string) => Promise<void>;
  /** Drops the public-site cache, so /links shows the YouTube player right away. */
  revalidate?: () => Promise<void>;
  /** For the link comment's /v address (default cashpick.kr). */
  siteHost?: string;
}

/** Link comments per KST day (commentThreads.insert, 50 quota units each). */
export const YOUTUBE_DAILY_COMMENTS = 30;

/**
 * Step 13-1e: one link comment under a public video. A failure is a note, not a failed upload.
 * YouTube's API cannot pin comments, so pinning is left to the operator in YouTube Studio.
 */
async function postLinkComment(
  deps: YoutubeUploadDeps,
  yt: YoutubeUploader,
  post: { id: number; code: string; commentId: string | null },
  youtubeId: string,
): Promise<string | null> {
  if (post.commentId) return null;
  try {
    await reserveDailyCall(deps.db, { provider: "youtube-upload", endpoint: "commentThreads.insert", limit: YOUTUBE_DAILY_COMMENTS, now: deps.now() });
    const text = buildYoutubeComment({ code: post.code, siteHost: deps.siteHost ?? "cashpick.kr" });
    // Last check before it goes out, as for the description.
    if (!text.startsWith(DISCLOSURE_TEXT)) return "링크 댓글 첫 줄에 대가성 문구가 없어 달지 않았습니다.";
    const commentId = await yt.comment(youtubeId, text);
    await updateSocialPost(deps.db, post.id, { status: "published", commentId });
    return null;
  } catch (e) {
    return `링크 댓글을 달지 못했습니다(${e instanceof Error && e.name === "DailyLimitError" ? "오늘 댓글 한도" : describeYoutubeError(e)}).`;
  }
}

const joinNotes = (...notes: (string | null)[]) => notes.filter(Boolean).join(" ") || null;

/**
 * The cover (the video's first screen) as the thumbnail. YouTube ignores a thumbnail sent while
 * the video is still processing (seen on 9TJ, 2026-12-19), so this waits for processing first.
 * A failure is a note, not a failed upload: the first frame is the cover anyway.
 */
async function setCover(deps: YoutubeUploadDeps, yt: YoutubeUploader, youtubeId: string, code: string): Promise<string | null> {
  try {
    const status = await yt.waitForProcessing(youtubeId, {
      beforeCall: () => recordCall(deps.db, { provider: "youtube-upload", endpoint: "videos.list", now: deps.now() }),
    });
    if (status === "processing") return "유튜브가 아직 영상을 처리 중이라 표지를 지정하지 못했습니다. 몇 분 뒤 '유튜브 정보 업데이트'를 누르세요.";
    await recordCall(deps.db, { provider: "youtube-upload", endpoint: "thumbnails.set", now: deps.now() });
    await yt.setThumbnail(youtubeId, await deps.storage.get(videoRenderKeys(code).cover));
    return null;
  } catch (e) {
    return `표지는 지정하지 못했습니다(${describeYoutubeError(e)}). 영상 첫 화면이 표지로 쓰입니다.`;
  }
}

export async function runUploadYoutube(deps: YoutubeUploadDeps, { socialPostId }: { socialPostId: number }): Promise<JobDetail> {
  const { db } = deps;
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post) throw new Error(`업로드 기록 #${socialPostId}을 찾을 수 없습니다.`);
  const fail = async (reason: string) => {
    await updateSocialPost(db, socialPostId, { status: "failed", error: reason });
    return new Error(reason);
  };
  if (post.platform !== "youtube") throw await fail("유튜브 업로드 기록이 아닙니다.");
  // Never a second copy on the same platform (private included, 2026-12-20).
  if (await hasPublishedSocialPost(db, post.videoId, "youtube", { exceptId: socialPostId })) throw await fail("이 영상은 이미 유튜브에 올라가 있어 다시 올리지 않았습니다.");
  if (!post.videoKey || (post.videoStatus !== "in_review" && post.videoStatus !== "distributed")) {
    throw await fail("렌더링이 끝난 영상만 올릴 수 있습니다.");
  }
  // Last check before anything goes out: the description must open with the fixed disclosure.
  if (!post.caption.startsWith(DISCLOSURE_TEXT)) throw await fail("설명 첫 줄에 대가성 문구가 없어 올리지 않았습니다.");
  const account = await getSocialAccount(db, "youtube", deps.key);
  if (!account) throw await fail("유튜브 채널이 연결되어 있지 않습니다. 채널 설정에서 먼저 연결하세요.");

  try {
    await reserveDailyCall(db, { provider: "youtube-upload", endpoint: "videos.insert", limit: YOUTUBE_DAILY_UPLOADS, now: deps.now() });
    await updateSocialPost(db, socialPostId, { status: "uploading", error: null });
    const yt = deps.youtube(account.token);
    const video = await deps.storage.get(post.videoKey);
    const visibility = post.visibility === "public" ? "public" : "private";
    const text = { title: post.title ?? post.caption.slice(0, 90), description: post.caption, tags: post.tags ?? [] };
    const { id, url } = await yt.upload({ video, ...text, privacy: visibility });
    const cover = await setCover(deps, yt, id, post.code);
    await updateSocialPost(db, socialPostId, { status: "published", externalId: id, url, error: cover, publishedAt: deps.now() });
    if (visibility === "public") {
      const comment = await postLinkComment(deps, yt, { id: socialPostId, code: post.code, commentId: post.commentId }, id);
      if (comment) await updateSocialPost(db, socialPostId, { status: "published", error: joinNotes(cover, comment) });
    }
    if (visibility === "public") {
      await markVideoDistributed(db, post.videoId, deps.now());
      await deps.revalidate?.().catch(() => undefined);
      await deps.notify?.(`유튜브에 공개로 올렸습니다: ${await videoLabel(db, { videoId: post.videoId })}`, `${text.title}\n${url}`).catch(() => undefined);
    }
    return { socialPostId, videoId: post.videoId, public: visibility === "public" ? 1 : 0 };
  } catch (e) {
    const reason = e instanceof Error && e.name === "DailyLimitError" ? `오늘 유튜브 업로드 한도(${YOUTUBE_DAILY_UPLOADS}회)를 다 썼습니다.` : describeYoutubeError(e);
    await updateSocialPost(db, socialPostId, { status: "failed", error: sanitizeError(reason) });
    throw e;
  }
}

/**
 * Step 13-1b: sends the row's (re-built) title, description and tags to the already uploaded
 * video and sets the cover again. Nothing is re-uploaded.
 */
export async function runUpdateYoutube(deps: YoutubeUploadDeps, { socialPostId }: { socialPostId: number }): Promise<JobDetail> {
  const { db } = deps;
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post) throw new Error(`업로드 기록 #${socialPostId}을 찾을 수 없습니다.`);
  const fail = async (reason: string) => {
    await updateSocialPost(db, socialPostId, { status: "failed", error: reason });
    return new Error(reason);
  };
  if (post.platform !== "youtube" || !post.externalId) throw await fail("유튜브에 올라간 영상이 아니라 업데이트할 수 없습니다.");
  const keep = async (reason: string) => {
    await updateSocialPost(db, socialPostId, { status: "published", error: reason });
    return new Error(reason);
  };
  if (!post.caption.startsWith(DISCLOSURE_TEXT)) throw await keep("설명 첫 줄에 대가성 문구가 없어 보내지 않았습니다.");
  const account = await getSocialAccount(db, "youtube", deps.key);
  if (!account) throw await keep("유튜브 채널이 연결되어 있지 않습니다. 채널 설정에서 먼저 연결하세요.");
  try {
    await reserveDailyCall(db, { provider: "youtube-upload", endpoint: "videos.update", limit: YOUTUBE_DAILY_UPLOADS * 3, now: deps.now() });
    await updateSocialPost(db, socialPostId, { status: "uploading", error: null });
    const yt = deps.youtube(account.token);
    await yt.update(post.externalId, { title: post.title ?? post.caption.slice(0, 90), description: post.caption, tags: post.tags ?? [] });
    const cover = await setCover(deps, yt, post.externalId, post.code);
    // A public video uploaded before 13-1e gets its link comment here (once).
    const comment = post.visibility === "public" ? await postLinkComment(deps, yt, { id: socialPostId, code: post.code, commentId: post.commentId }, post.externalId) : null;
    await updateSocialPost(db, socialPostId, { status: "published", error: joinNotes(cover, comment) });
    return { socialPostId, videoId: post.videoId, updated: 1 };
  } catch (e) {
    // The video is still on YouTube: keep it "published" (a "failed" row would re-open a
    // duplicate public upload) and keep the reason.
    await updateSocialPost(db, socialPostId, { status: "published", error: `정보 업데이트 실패: ${sanitizeError(describeYoutubeError(e))}` });
    throw e;
  }
}
