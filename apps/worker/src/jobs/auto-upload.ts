// Step 13-1d: the per-platform auto-upload switch. Runs after a QA job: a video whose QA verdict is
// "pass" goes to YouTube as a public post (upload-youtube). Anything else waits for a person, who
// gets a Telegram note. A later "all platforms" switch (13-5) will sit on top of these.
import {
  buildYoutubeText,
  createSocialPost,
  getAdminVideo,
  hasActiveSocialPost,
  hasPublicSocialPost,
  listSocialAccounts,
  type ContentDb,
} from "@repo/content";
import { getAutomation, schema } from "@repo/db";
import { eq } from "drizzle-orm";
import type { JobDeps } from "./types";

export type AutoUploadOutcome = "off" | "queued" | "needs-review" | "re-rendering" | "already-uploaded" | "no-channel" | "no-script" | "post-not-published";

export async function autoUploadAfterQa(
  deps: { db: ContentDb; now: () => Date; enqueueVideo?: JobDeps["enqueueVideo"]; notify?: JobDeps["notify"]; siteHost: string },
  { videoId, verdict, retried }: { videoId: number; verdict: "pass" | "fail" | "incomplete"; retried: boolean },
): Promise<AutoUploadOutcome> {
  const { db } = deps;
  if (!(await getAutomation(db)).youtubeAutoUpload || !deps.enqueueVideo) return "off";
  // A render problem was re-queued: the next QA decides.
  if (retried) return "re-rendering";
  const video = await getAdminVideo(db, videoId);
  if (!video?.script) return "no-script";
  const say = (title: string, detail: string) => deps.notify?.(title, detail).catch(() => undefined);
  if (verdict !== "pass") {
    await say(`영상 ${video.code} 확인 필요`, `QA 판정이 "${verdict === "fail" ? "실패" : "일부 확인 못함"}"이라 유튜브에 자동으로 올리지 않았습니다. /admin/videos/${videoId}에서 QA 리포트를 보고 직접 올려 주세요.`);
    return "needs-review";
  }
  if ((await hasPublicSocialPost(db, videoId, "youtube")) || (await hasActiveSocialPost(db, videoId, "youtube"))) return "already-uploaded";
  // The description points at /v/<code>, which only opens for a published guide.
  const [post] = await db.select({ status: schema.posts.status }).from(schema.posts).where(eq(schema.posts.id, video.postId));
  if (post?.status !== "published") return "post-not-published";
  if (!(await listSocialAccounts(db)).some((a) => a.platform === "youtube")) {
    await say(`영상 ${video.code} 유튜브 자동 업로드 못함`, "유튜브 채널이 연결되어 있지 않습니다. 채널 연결에서 유튜브를 연결하세요.");
    return "no-channel";
  }
  const { title, description, tags } = buildYoutubeText({ script: video.script, code: video.code, siteHost: deps.siteHost });
  const socialPostId = await createSocialPost(db, { videoId, platform: "youtube", visibility: "public", title, caption: description, tags, now: deps.now() });
  await deps.enqueueVideo("upload-youtube", { socialPostId });
  return "queued";
}
