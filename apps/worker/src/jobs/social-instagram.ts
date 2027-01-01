// Step 13-3: posts a finished video to the connected Instagram account (Unified login) as a Reel
// (with the cover), then our own comment with the /v address to copy (links in Instagram captions
// and comments are not clickable; readers go through the profile link). Instagram has neither a
// private mode nor an API delete: a test reel is removed in the Instagram app.
// Calls are recorded in api_usage first and capped per KST day.
import {
  DISCLOSURE_TEXT,
  buildInstagramComment,
  getSocialAccount,
  getSocialPostForUpload,
  markVideoDistributed,
  updateSocialPost,
  videoRenderKeys,
  type ContentDb,
  hasPublishedSocialPost,
} from "@repo/content";
import { describeInstagramError, reserveDailyCall, type InstagramClient } from "@repo/video";
import { sanitizeError } from "../sanitize";
import { videoLabel } from "./shared";
import type { JobDetail } from "./types";

/** Far below Instagram's own limit (50–100 published posts a rolling day). */
export const INSTAGRAM_DAILY_POSTS = 10;
export const INSTAGRAM_DAILY_COMMENTS = 10;

export interface InstagramDeps {
  db: ContentDb;
  now: () => Date;
  key: Buffer;
  instagram: (token: string, userId: string) => InstagramClient;
  /** A short-lived GET URL for an R2 object (Instagram downloads the MP4 and the cover); null without R2. */
  presign: (key: string) => string | null;
  siteHost?: string;
  notify?: (title: string, detail: string) => Promise<void>;
}

/**
 * The account's client. Unified login gives a system-user token that does not expire, so there is
 * no refresh: a revoked token (190) surfaces as "다시 연결하세요" from describeInstagramError.
 */
async function instagramClient(deps: InstagramDeps): Promise<InstagramClient | null> {
  const account = await getSocialAccount(deps.db, "instagram", deps.key);
  return account ? deps.instagram(account.token, account.externalId) : null;
}

export async function runUploadInstagram(deps: InstagramDeps, { socialPostId }: { socialPostId: number }): Promise<JobDetail> {
  const { db } = deps;
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post) throw new Error(`업로드 기록 #${socialPostId}을 찾을 수 없습니다.`);
  const fail = async (reason: string) => {
    await updateSocialPost(db, socialPostId, { status: "failed", error: reason });
    return new Error(reason);
  };
  if (post.platform !== "instagram") throw await fail("인스타그램 업로드 기록이 아닙니다.");
  // Never a second copy on the same platform (private included, 2026-12-20).
  if (await hasPublishedSocialPost(db, post.videoId, "instagram", { exceptId: socialPostId })) throw await fail("이 영상은 이미 인스타그램에 올라가 있어 다시 올리지 않았습니다.");
  if (!post.videoKey || (post.videoStatus !== "in_review" && post.videoStatus !== "distributed")) throw await fail("렌더링이 끝난 영상만 올릴 수 있습니다.");
  // Last check before anything goes out: the caption must open with the fixed disclosure.
  if (!post.caption.startsWith(DISCLOSURE_TEXT)) throw await fail("캡션 첫 줄에 대가성 문구가 없어 올리지 않았습니다.");
  const videoUrl = deps.presign(post.videoKey);
  const coverUrl = deps.presign(videoRenderKeys(post.code).cover);
  if (!videoUrl || !coverUrl) throw await fail("영상 파일 주소를 만들 수 없습니다(R2 설정 확인).");
  const client = await instagramClient(deps);
  if (!client) throw await fail("인스타그램 계정이 연결되어 있지 않습니다. 채널 연결에서 먼저 연결하세요.");

  let published: { id: string; permalink: string | null; note: string | null };
  try {
    await reserveDailyCall(db, { provider: "instagram", endpoint: "publish", limit: INSTAGRAM_DAILY_POSTS, now: deps.now() });
    await updateSocialPost(db, socialPostId, { status: "uploading", error: null });
    published = await client.publishReel({ videoUrl, coverUrl, caption: post.caption });
  } catch (e) {
    const reason = e instanceof Error && e.name === "DailyLimitError" ? `오늘 인스타그램 게시 한도(${INSTAGRAM_DAILY_POSTS}회)를 다 썼습니다.` : describeInstagramError(e);
    await updateSocialPost(db, socialPostId, { status: "failed", error: sanitizeError(reason) });
    throw e;
  }
  const url = published.permalink ?? undefined;
  await updateSocialPost(db, socialPostId, { status: "published", externalId: published.id, url, error: published.note, publishedAt: deps.now() });
  await markVideoDistributed(db, post.videoId, deps.now());

  // The address comment: a failure is a note (the reel is up), never a second reel.
  if (!post.commentId) {
    try {
      const text = buildInstagramComment({ code: post.code, siteHost: deps.siteHost ?? "cashpick.kr" });
      if (!text.startsWith(DISCLOSURE_TEXT)) throw new Error("댓글 첫 줄에 대가성 문구가 없습니다");
      await reserveDailyCall(db, { provider: "instagram", endpoint: "comment", limit: INSTAGRAM_DAILY_COMMENTS, now: deps.now() });
      const commentId = await client.comment(published.id, text);
      await updateSocialPost(db, socialPostId, { status: "published", commentId });
    } catch (e) {
      const why = e instanceof Error && e.name === "DailyLimitError" ? "오늘 댓글 한도" : describeInstagramError(e);
      const note = [published.note, `주소 댓글을 달지 못했습니다(${why}).`].filter(Boolean).join(" ");
      await updateSocialPost(db, socialPostId, { status: "published", error: sanitizeError(note) });
    }
  }
  await deps.notify?.(`인스타그램 릴스에 올렸습니다: ${await videoLabel(db, { videoId: post.videoId })}`, url ?? `게시물 ${published.id}`).catch(() => undefined);
  return { socialPostId, videoId: post.videoId, public: 1 };
}
