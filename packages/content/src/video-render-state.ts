// Step 11-3b: the render hand-off. The worker uploads a manifest to R2 and starts a GitHub Actions
// run; the run renders the MP4 and thumbnails and reports back to /api/render-callback with an
// HMAC-signed body. Only the run that was started last (render_id) can change the video.
import { schema, type VideoStatus } from "@repo/db";
import { and, asc, eq } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ContentDb } from "./db";
import { RenderPropsSchema, isCoupangImageUrl } from "./video-render";
import { VideoScriptSchema, VideoStateError, VideoVoiceSchema } from "./videos";

/** A run that has not reported back in 30 minutes (the job limit is 20) can be started again. */
export const RENDER_STALE_MS = 30 * 60_000;

export function videoRenderKeys(code: string) {
  const dir = `videos/${code}`;
  return {
    manifest: `${dir}/render.json`,
    voice: `${dir}/voice.wav`,
    video: `${dir}/video.mp4`,
    cover: `${dir}/cover.jpg`,
    og: `${dir}/og.jpg`,
    backdrop: (i: number) => `${dir}/backdrop-${i}.jpg`,
  };
}

/** What GitHub Actions reads from R2: the props plus where the narration and backgrounds are. */
export const RenderManifestSchema = z.strictObject({
  renderId: z.string().min(1).max(64),
  code: z.string().min(1),
  props: RenderPropsSchema,
  voiceKey: z.string().min(1),
  /** One entry per scene plus the end card; null where no background was made. */
  backdropKeys: z.array(z.string().min(1).nullable()),
});
export type RenderManifest = z.infer<typeof RenderManifestSchema>;

export const RenderCallbackSchema = z.strictObject({
  code: z.string().min(1).max(8),
  renderId: z.string().min(1).max(64),
  ok: z.boolean(),
  durationSec: z.number().int().positive().max(120).optional(),
  error: z.string().max(500).optional(),
});
export type RenderCallback = z.infer<typeof RenderCallbackSchema>;

export function signRenderCallback(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function verifyRenderCallback(secret: string, body: string, signature: string): boolean {
  if (!secret || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const want = Buffer.from(signRenderCallback(secret, body), "hex");
  const got = Buffer.from(signature, "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

const v = schema.videos;

export async function getVideoForRender(db: ContentDb, videoId: number) {
  if (!Number.isInteger(videoId)) return null;
  const [row] = await db
    .select({ video: v, postTitle: schema.posts.title })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(eq(v.id, videoId));
  if (!row) return null;
  const x = row.video;
  // Coupang API images of the post's products, except products a seller asked us to blind.
  const products = await db
    .select({ id: schema.products.id, imageUrl: schema.products.imageUrl, optOut: schema.products.videoImageOptOut })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, x.postId))
    .orderBy(asc(schema.postProducts.rank));
  const productImages: Record<number, string> = {};
  for (const p of products) if (p.imageUrl && !p.optOut && isCoupangImageUrl(p.imageUrl)) productImages[p.id] = p.imageUrl;
  return {
    productImages,
    id: x.id,
    code: x.code,
    postId: x.postId,
    postTitle: row.postTitle,
    status: x.status,
    script: VideoScriptSchema.safeParse(x.scriptJson).data ?? null,
    voice: VideoVoiceSchema.safeParse(x.voiceJson).data ?? null,
    voiceKey: x.voiceUrl,
    videoKey: x.videoUrl,
    updatedAt: x.updatedAt,
  };
}
type RenderableVideo = NonNullable<Awaited<ReturnType<typeof getVideoForRender>>>;

/** Why a render cannot start now (Korean, shown in the admin), or null. */
export function renderBlockReason(
  video: Pick<RenderableVideo, "status" | "script" | "voice" | "voiceKey" | "updatedAt">,
  now: Date,
): string | null {
  if (!video.script) return "대본이 없습니다. 대본부터 만드세요.";
  if (!video.voice || !video.voiceKey) return "음성이 없습니다. 음성부터 만드세요.";
  if (video.status === "rendering" && now.getTime() - video.updatedAt.getTime() < RENDER_STALE_MS) {
    return "이미 렌더링 중입니다. 30분이 지나도 끝나지 않으면 다시 누를 수 있습니다.";
  }
  if (video.status === "distributed" || video.status === "failed") return "이 단계의 영상은 렌더링할 수 없습니다.";
  return null;
}

/**
 * Marks the video as rendering under a new run id. Returns the stage to go back to if the
 * dispatch fails (a stale run counts as whatever its MP4 says: review when one exists).
 */
export async function startVideoRender(
  db: ContentDb,
  { videoId, renderId, now }: { videoId: number; renderId: string; now: Date },
): Promise<{ previousStatus: VideoStatus }> {
  const video = await getVideoForRender(db, videoId);
  if (!video) throw new VideoStateError("영상을 찾을 수 없습니다.");
  const reason = renderBlockReason(video, now);
  if (reason) throw new VideoStateError(reason);
  const previousStatus: VideoStatus = video.status === "rendering" ? (video.videoKey ? "in_review" : "script") : video.status;
  const rows = await db
    .update(v)
    .set({ status: "rendering", renderId, error: null, updatedAt: now })
    // Compare-and-set on the stage we checked, so two clicks cannot both start a run.
    .where(and(eq(v.id, videoId), eq(v.status, video.status), eq(v.updatedAt, video.updatedAt)))
    .returning({ id: v.id });
  if (rows.length === 0) throw new VideoStateError("영상 상태가 방금 바뀌었습니다. 새로 고친 뒤 다시 시도하세요.");
  return { previousStatus };
}

/** The dispatch failed: put the stage back and keep the reason. */
export async function revertVideoRender(
  db: ContentDb,
  { videoId, renderId, previousStatus, error, now }: { videoId: number; renderId: string; previousStatus: VideoStatus; error: string; now: Date },
): Promise<void> {
  await db
    .update(v)
    .set({ status: previousStatus, renderId: null, error, updatedAt: now })
    .where(and(eq(v.id, videoId), eq(v.renderId, renderId)));
}

/** Applies a verified callback. Anything but the current run of a rendering video is ignored. */
export async function completeVideoRender(
  db: ContentDb,
  { payload, now }: { payload: RenderCallback; now: Date },
): Promise<{ applied: false } | { applied: true; videoId: number; status: VideoStatus }> {
  const [row] = await db
    .select()
    .from(v)
    .where(and(eq(v.code, payload.code), eq(v.status, "rendering"), eq(v.renderId, payload.renderId)));
  if (!row) return { applied: false };
  const where = and(eq(v.id, row.id), eq(v.renderId, payload.renderId));
  if (payload.ok) {
    await db
      .update(v)
      .set({
        status: "in_review",
        videoUrl: videoRenderKeys(row.code).video,
        renderedAt: now,
        renderId: null,
        error: null,
        updatedAt: now,
        ...(payload.durationSec ? { durationSec: payload.durationSec } : {}),
      })
      .where(where);
    return { applied: true, videoId: row.id, status: "in_review" };
  }
  // Files are uploaded only after a successful render, so an older MP4 is normally still intact.
  const status: VideoStatus = row.videoUrl ? "in_review" : "script";
  const reason = payload.error?.trim() || "원인을 알 수 없습니다.";
  await db
    .update(v)
    .set({ status, renderId: null, error: `렌더링에 실패했습니다: ${reason}`, updatedAt: now })
    .where(where);
  return { applied: true, videoId: row.id, status };
}

/** Blind request from a seller or Coupang: stop (or resume) using the product's image in videos. */
export async function setProductVideoImageOptOut(
  db: ContentDb,
  { productId, optOut }: { productId: number; optOut: boolean },
): Promise<boolean> {
  if (!Number.isInteger(productId)) return false;
  const rows = await db
    .update(schema.products)
    .set({ videoImageOptOut: optOut })
    .where(eq(schema.products.id, productId))
    .returning({ id: schema.products.id });
  return rows.length > 0;
}
