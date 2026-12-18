// Step 13-1: uploads a finished video to the connected YouTube channel (private in test mode).
// The admin creates the social_posts row (title and description from buildYoutubeText); this job
// fills in the result. Calls are recorded in api_usage first and capped per KST day.
import {
  DISCLOSURE_TEXT,
  getSocialAccount,
  getSocialPostForUpload,
  markVideoDistributed,
  updateSocialPost,
  videoRenderKeys,
  type ContentDb,
} from "@repo/content";
import { describeYoutubeError, recordCall, reserveDailyCall, type ObjectStorage, type YoutubeUploader } from "@repo/video";
import { sanitizeError } from "../sanitize";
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
    const { id, url } = await yt.upload({ video, title: post.title ?? post.caption.slice(0, 90), description: post.caption, privacy: visibility });
    // The cover is the video's first frame anyway: a refused thumbnail (unverified channel,
    // still processing) is noted, not a failed upload.
    let note: string | null = null;
    try {
      await recordCall(db, { provider: "youtube-upload", endpoint: "thumbnails.set", now: deps.now() });
      await yt.setThumbnail(id, await deps.storage.get(videoRenderKeys(post.code).cover));
    } catch (e) {
      note = `표지는 지정하지 못했습니다(${describeYoutubeError(e)}). 영상 첫 화면이 표지로 쓰입니다.`;
    }
    await updateSocialPost(db, socialPostId, { status: "published", externalId: id, url, error: note, publishedAt: deps.now() });
    if (visibility === "public") await markVideoDistributed(db, post.videoId, deps.now());
    return { socialPostId, videoId: post.videoId, public: visibility === "public" ? 1 : 0 };
  } catch (e) {
    const reason = e instanceof Error && e.name === "DailyLimitError" ? `오늘 유튜브 업로드 한도(${YOUTUBE_DAILY_UPLOADS}회)를 다 썼습니다.` : describeYoutubeError(e);
    await updateSocialPost(db, socialPostId, { status: "failed", error: sanitizeError(reason) });
    throw e;
  }
}
