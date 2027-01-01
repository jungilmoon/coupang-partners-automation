// Step 13-1d / 13-2 / 13-3: the per-platform auto-upload switches. Runs after a QA job: a video whose QA
// verdict is "pass" goes public to every platform whose switch is on (YouTube: upload-youtube,
// Threads: upload-threads with the link reply, Instagram: upload-instagram with the address comment). Anything else waits for a person, who gets one
// Telegram note. A later "all platforms" switch (13-5) will sit on top of these.
import {
  buildInstagramCaption,
  buildThreadsText,
  buildYoutubeText,
  createSocialPost,
  getAdminVideo,
  hasActiveSocialPost,
  hasPublishedSocialPost,
  isVideoHeld,
  listSocialAccounts,
  type ContentDb,
} from "@repo/content";
import { getAutomation, schema, type SocialPlatform } from "@repo/db";
import { and, eq } from "drizzle-orm";
import { automationBudgetPaused } from "./budget-guard";
import { videoLabel } from "./shared";
import type { JobDeps } from "./types";

export type AutoUploadOutcome =
  | "held"
  | "off"
  | "queued"
  | "needs-review"
  | "re-rendering"
  | "already-uploaded"
  | "no-channel"
  | "no-script"
  | "post-not-published"
  // Step 15: every 5th video waits for a person; nothing runs while a daily cap is near its limit.
  | "budget-paused";
export type AutoUploadPlatform = Extract<SocialPlatform, "youtube" | "threads" | "instagram">;

const NAMES: Record<AutoUploadPlatform, string> = { youtube: "유튜브", threads: "스레드", instagram: "인스타그램" };

export async function autoUploadAfterQa(
  deps: { db: ContentDb; now: () => Date; enqueueVideo?: JobDeps["enqueueVideo"]; notify?: JobDeps["notify"]; siteHost: string },
  { videoId, verdict, retried, pastBudget = false }: { videoId: number; verdict: "pass" | "fail" | "incomplete"; retried: boolean; /** In the evening today's videos go out on what is left of the caps. */ pastBudget?: boolean },
): Promise<Record<AutoUploadPlatform, AutoUploadOutcome>> {
  const { db } = deps;
  const automation = await getAutomation(db);
  const on = { youtube: automation.youtubeAutoUpload, threads: automation.threadsAutoUpload, instagram: automation.instagramAutoUpload };
  const result: Record<AutoUploadPlatform, AutoUploadOutcome> = { youtube: "off", threads: "off", instagram: "off" };
  const active = (Object.keys(on) as AutoUploadPlatform[]).filter((p) => on[p]);
  if (active.length === 0 || !deps.enqueueVideo) return result;
  const all = (o: AutoUploadOutcome) => {
    for (const p of active) result[p] = o;
    return result;
  };
  // Waiting its turn (one a day): a re-render that passes QA must not make it public now. A failed one is still told.
  if (verdict === "pass" && (await isVideoHeld(db, videoId))) return all("held");
  // A render problem was re-queued: the next QA decides.
  if (retried) return all("re-rendering");
  const video = await getAdminVideo(db, videoId);
  if (!video?.script) return all("no-script");
  const say = (title: string, detail: string) => deps.notify?.(title, detail).catch(() => undefined);
  if (verdict !== "pass") {
    const where = active.map((p) => NAMES[p]).join("·");
    await say(`${await videoLabel(db, { videoId })} 확인 필요`, `QA 판정이 "${verdict === "fail" ? "실패" : "일부 확인 못함"}"이라 ${where}에 자동으로 올리지 않았습니다. /admin/videos/${videoId}에서 QA 리포트를 보고 직접 올려 주세요.`);
    return all("needs-review");
  }
  // The texts point at /v/<code>, which only opens for a published guide.
  const [post] = await db.select({ status: schema.posts.status }).from(schema.posts).where(eq(schema.posts.id, video.postId));
  const accounts = await listSocialAccounts(db);

  const eligible: AutoUploadPlatform[] = [];
  for (const platform of active) {
    // A post the operator deleted stays deleted: only a person uploads it again.
    const deleted = await db
      .select({ id: schema.socialPosts.id })
      .from(schema.socialPosts)
      .where(and(eq(schema.socialPosts.videoId, videoId), eq(schema.socialPosts.platform, platform), eq(schema.socialPosts.status, "deleted")));
    if (deleted.length > 0 || (await hasPublishedSocialPost(db, videoId, platform)) || (await hasActiveSocialPost(db, videoId, platform))) {
      result[platform] = "already-uploaded";
      continue;
    }
    if (post?.status !== "published") {
      result[platform] = "post-not-published";
      continue;
    }
    if (!accounts.some((a) => a.platform === platform)) {
      await say(`${await videoLabel(db, { videoId })} ${NAMES[platform]} 자동 업로드 못함`, `${NAMES[platform]} 계정이 연결되어 있지 않습니다. 채널 연결에서 ${NAMES[platform]} 계정을 연결하세요.`);
      result[platform] = "no-channel";
      continue;
    }
    eligible.push(platform);
  }
  if (eligible.length === 0) return result;
  const some = (o: AutoUploadOutcome) => {
    for (const p of eligible) result[p] = o;
    return result;
  };
  if (!pastBudget && (await automationBudgetPaused(deps))) return some("budget-paused");
  // A row without a job would look like an upload on its way for ever.
  const queue = async (name: "upload-youtube" | "upload-threads" | "upload-instagram", socialPostId: number) => {
    try {
      await deps.enqueueVideo!(name, { socialPostId });
    } catch (e) {
      await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, socialPostId));
      throw e;
    }
  };
  for (const platform of eligible) {
    if (platform === "youtube") {
      const { title, description, tags } = buildYoutubeText({ script: video.script, code: video.code, stock: video.stock, siteHost: deps.siteHost });
      const socialPostId = await createSocialPost(db, { videoId, platform, visibility: "public", title, caption: description, tags, now: deps.now() });
      await queue("upload-youtube", socialPostId);
    } else if (platform === "threads") {
      const caption = buildThreadsText({ script: video.script, code: video.code, stock: video.stock });
      const socialPostId = await createSocialPost(db, { videoId, platform, visibility: "public", title: null, caption, tags: [], now: deps.now() });
      await queue("upload-threads", socialPostId);
    } else {
      const caption = buildInstagramCaption({ script: video.script, code: video.code, stock: video.stock });
      const socialPostId = await createSocialPost(db, { videoId, platform, visibility: "public", title: null, caption, tags: [], now: deps.now() });
      await queue("upload-instagram", socialPostId);
    }
    result[platform] = "queued";
  }
  return result;
}
