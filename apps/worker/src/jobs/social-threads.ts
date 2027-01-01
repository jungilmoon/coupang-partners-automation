// Step 13-2: posts a finished video to the connected Threads account, then our own reply with
// the /v link (links in Threads text are clickable; a video post takes no link attachment).
// Threads has no private mode, so the admin can take a post down again (delete-threads).
// Calls are recorded in api_usage first and capped per KST day.
import {
  DISCLOSURE_TEXT,
  buildThreadsReply,
  getSocialAccount,
  getSocialPostForUpload,
  markVideoDistributed,
  updateSocialAccountToken,
  updateSocialPost,
  type ContentDb,
  hasPublishedSocialPost,
} from "@repo/content";
import { describeThreadsError, reserveDailyCall, type ThreadsClient } from "@repo/video";
import { sanitizeError } from "../sanitize";
import { videoLabel } from "./shared";
import type { JobDetail } from "./types";

/** Far below Threads' own limits (250 posts and 1,000 replies a rolling day). */
export const THREADS_DAILY_POSTS = 10;
export const THREADS_DAILY_REPLIES = 10;
/** Refresh the 60-day token when it has fewer days than this left. */
export const THREADS_REFRESH_BEFORE_MS = 7 * 24 * 3600 * 1000;

export interface ThreadsDeps {
  db: ContentDb;
  now: () => Date;
  key: Buffer;
  threads: (token: string, userId: string) => ThreadsClient;
  /** A short-lived GET URL for the rendered MP4 (Threads downloads it); null without R2. */
  presign: (key: string) => string | null;
  siteHost?: string;
  notify?: (title: string, detail: string) => Promise<void>;
}

/** The account's client, refreshing a token close to expiry first (and storing the new one). */
async function threadsClient(deps: ThreadsDeps): Promise<ThreadsClient | null> {
  const account = await getSocialAccount(deps.db, "threads", deps.key);
  if (!account) return null;
  const client = deps.threads(account.token, account.externalId);
  const now = deps.now();
  if (!account.expiresAt || account.expiresAt.getTime() - now.getTime() > THREADS_REFRESH_BEFORE_MS) return client;
  try {
    const fresh = await client.refreshToken();
    await updateSocialAccountToken(deps.db, { platform: "threads", token: fresh.token, expiresAt: new Date(now.getTime() + fresh.expiresIn * 1000), key: deps.key, now });
    return deps.threads(fresh.token, account.externalId);
  } catch (e) {
    // The old token still works until it expires; say so once per job.
    await deps.notify?.("스레드 토큰 갱신 실패", `${describeThreadsError(e)} 만료 전에 채널 연결에서 스레드를 다시 연결하세요.`).catch(() => undefined);
    return client;
  }
}

export async function runUploadThreads(deps: ThreadsDeps, { socialPostId }: { socialPostId: number }): Promise<JobDetail> {
  const { db } = deps;
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post) throw new Error(`업로드 기록 #${socialPostId}을 찾을 수 없습니다.`);
  const fail = async (reason: string) => {
    await updateSocialPost(db, socialPostId, { status: "failed", error: reason });
    return new Error(reason);
  };
  if (post.platform !== "threads") throw await fail("스레드 업로드 기록이 아닙니다.");
  // Never a second copy on the same platform (private included, 2026-12-20).
  if (await hasPublishedSocialPost(db, post.videoId, "threads", { exceptId: socialPostId })) throw await fail("이 영상은 이미 스레드에 올라가 있어 다시 올리지 않았습니다.");
  if (!post.videoKey || (post.videoStatus !== "in_review" && post.videoStatus !== "distributed")) throw await fail("렌더링이 끝난 영상만 올릴 수 있습니다.");
  // Last check before anything goes out: the post must open with the fixed disclosure.
  if (!post.caption.startsWith(DISCLOSURE_TEXT)) throw await fail("본문 첫 줄에 대가성 문구가 없어 올리지 않았습니다.");
  const videoUrl = deps.presign(post.videoKey);
  if (!videoUrl) throw await fail("영상 파일 주소를 만들 수 없습니다(R2 설정 확인).");
  const client = await threadsClient(deps);
  if (!client) throw await fail("스레드 계정이 연결되어 있지 않습니다. 채널 연결에서 먼저 연결하세요.");

  let published: { id: string; permalink: string | null };
  try {
    await reserveDailyCall(db, { provider: "threads", endpoint: "publish", limit: THREADS_DAILY_POSTS, now: deps.now() });
    await updateSocialPost(db, socialPostId, { status: "uploading", error: null });
    published = await client.publishVideo({ videoUrl, text: post.caption });
  } catch (e) {
    const reason = e instanceof Error && e.name === "DailyLimitError" ? `오늘 스레드 게시 한도(${THREADS_DAILY_POSTS}회)를 다 썼습니다.` : describeThreadsError(e);
    await updateSocialPost(db, socialPostId, { status: "failed", error: sanitizeError(reason) });
    throw e;
  }
  const url = published.permalink ?? undefined;
  await updateSocialPost(db, socialPostId, { status: "published", externalId: published.id, url, error: null, publishedAt: deps.now() });
  await markVideoDistributed(db, post.videoId, deps.now());

  // The link reply: a failure is a note (the post is up), never a second post.
  try {
    const text = buildThreadsReply({ code: post.code, siteHost: deps.siteHost ?? "cashpick.kr" });
    if (!text.startsWith(DISCLOSURE_TEXT)) throw new Error("답글 첫 줄에 대가성 문구가 없습니다");
    await reserveDailyCall(db, { provider: "threads", endpoint: "reply", limit: THREADS_DAILY_REPLIES, now: deps.now() });
    const replyId = await client.reply({ replyToId: published.id, text });
    await updateSocialPost(db, socialPostId, { status: "published", commentId: replyId });
  } catch (e) {
    const why = e instanceof Error && e.name === "DailyLimitError" ? "오늘 답글 한도" : describeThreadsError(e);
    await updateSocialPost(db, socialPostId, { status: "published", error: sanitizeError(`링크 답글을 달지 못했습니다(${why}).`) });
  }
  await deps.notify?.(`스레드에 올렸습니다: ${await videoLabel(db, { videoId: post.videoId })}`, url ?? `게시물 ${published.id}`).catch(() => undefined);
  return { socialPostId, videoId: post.videoId, public: 1 };
}

/** Takes a post down on Threads (Threads has no private mode; this is the test-mode undo). */
export async function runDeleteThreads(deps: ThreadsDeps, { socialPostId }: { socialPostId: number }): Promise<JobDetail> {
  const { db } = deps;
  const post = await getSocialPostForUpload(db, socialPostId);
  if (!post) throw new Error(`업로드 기록 #${socialPostId}을 찾을 수 없습니다.`);
  if (post.platform !== "threads" || !post.externalId) throw new Error("스레드에 올라간 게시물이 아닙니다.");
  const client = await threadsClient(deps);
  if (!client) {
    await updateSocialPost(db, socialPostId, { status: "published", error: "스레드 계정이 연결되어 있지 않아 삭제하지 못했습니다." });
    throw new Error("스레드 계정이 연결되어 있지 않습니다.");
  }
  try {
    await client.deletePost(post.externalId);
  } catch (e) {
    await updateSocialPost(db, socialPostId, { status: "published", error: sanitizeError(`삭제하지 못했습니다: ${describeThreadsError(e)}`) });
    throw e;
  }
  await updateSocialPost(db, socialPostId, { status: "deleted", error: null });
  return { socialPostId, videoId: post.videoId, deleted: 1 };
}
