// Step 11-3b: the render hand-off. The worker uploads a manifest to R2 and starts a GitHub Actions
// run; the run renders the MP4 and thumbnails and reports back to /api/render-callback with an
// HMAC-signed body. Only the run that was started last (render_id) can change the video.
import { schema, type VideoStatus } from "@repo/db";
import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ContentDb } from "./db";
import { RenderPropsSchema, isCoupangImageUrl } from "./video-render";
import { AD_SHOTS, AdAssetsSchema, type AdAssets } from "./video-ad";
import { FootageCreditSchema } from "./video-footage";
import { shownFootage } from "./stock-library";
import { isVideoStyle } from "./video-style";
import { QA_MAX_AUTO_RETRIES, QaMeasurementsSchema, QaReportSchema, QaStateSchema, type QaReport } from "./video-qa";

export { QA_MAX_AUTO_RETRIES, QaStateSchema };
export type { QaState } from "./video-qa";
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
    adClip: `${dir}/ad-clip.mp4`,
    adScene: (i: number) => `${dir}/ad-scene-${i}.jpg`,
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
  /** Ad-style videos: the stock clip of each staged scene, whether there is a plan B clip, and the
   *  photos of other products of the guide for the last screen. */
  ad: z
    .strictObject({
      footage: AdAssetsSchema.shape.footage,
      pictures: AdAssetsSchema.shape.pictures,
      /** Scenes whose picture is a real photo, not a drawn one: the label must say so. */
      photos: z.array(z.number().int().min(0).max(AD_SHOTS - 1)).max(AD_SHOTS).optional(),
      clip: z.boolean(),
      others: z.array(z.string().refine(isCoupangImageUrl, { message: "product images must be Coupang API image URLs" })).max(3),
    })
    .optional(),
});
export type RenderManifest = z.infer<typeof RenderManifestSchema>;

export const RenderCallbackSchema = z.strictObject({
  code: z.string().min(1).max(8),
  renderId: z.string().min(1).max(64),
  ok: z.boolean(),
  durationSec: z.number().int().positive().max(120).optional(),
  error: z.string().max(500).optional(),
  /** The stock clips that are in the MP4. */
  footage: z.array(FootageCreditSchema).max(AD_SHOTS).optional(),
  /** Step 12: measured on GitHub Actions right after the render (spec, silences, black/frozen frames). */
  measurements: QaMeasurementsSchema.optional(),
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

/** Coupang API images of a post's products (rank order), except products a seller asked us to blind. */
async function postProductImages(db: ContentDb, postId: number) {
  const products = await db
    .select({ id: schema.products.id, name: schema.products.name, imageUrl: schema.products.imageUrl, optOut: schema.products.videoImageOptOut })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(schema.postProducts.rank));
  const usable = products.flatMap((p) => (p.imageUrl && !p.optOut && isCoupangImageUrl(p.imageUrl) ? [{ productId: p.id, name: p.name, url: p.imageUrl }] : []));
  return { usable };
}

/** The photos an ad may be built around, best rank first. */
export const listAdPhotoCandidates = async (db: ContentDb, postId: number): Promise<{ productId: number; name: string; url: string }[]> => (await postProductImages(db, postId)).usable;

export async function getVideoForRender(db: ContentDb, videoId: number) {
  if (!Number.isInteger(videoId)) return null;
  const [row] = await db
    .select({ video: v, postTitle: schema.posts.title })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(eq(v.id, videoId));
  if (!row) return null;
  const x = row.video;
  const images = await postProductImages(db, x.postId);
  const productImages: Record<number, string> = Object.fromEntries(images.usable.map((p) => [p.productId, p.url]));
  return {
    productImages,
    /** Products whose photo may be shown, best rank first. */
    photoProducts: images.usable,
    id: x.id,
    code: x.code,
    postId: x.postId,
    postTitle: row.postTitle,
    status: x.status,
    script: VideoScriptSchema.safeParse(x.scriptJson).data ?? null,
    voice: VideoVoiceSchema.safeParse(x.voiceJson).data ?? null,
    voiceKey: x.voiceUrl,
    videoKey: x.videoUrl,
    style: isVideoStyle(x.style) ? x.style : ("classic" as const),
    adAssets: AdAssetsSchema.safeParse(x.adAssets).data ?? null,
    updatedAt: x.updatedAt,
  };
}
/** Remembers the chosen footage and the paid clip, so a re-render does not search (or pay) again. */
export async function saveAdAssets(db: ContentDb, { videoId, renderId, assets }: { videoId: number; renderId: string; assets: AdAssets }): Promise<void> {
  const where = and(eq(v.id, videoId), eq(v.renderId, renderId));
  const [row] = await db.select({ adAssets: v.adAssets, videoUrl: v.videoUrl }).from(v).where(where);
  // The older MP4 stays public until the new one is done: so do its credits and the clips it shows.
  const before = AdAssetsSchema.safeParse(row?.adAssets).data;
  const credits = before?.credits;
  const shown = before?.shown ?? (row?.videoUrl ? shownFootage(before).slice(0, AD_SHOTS) : undefined);
  const saved = await db.update(v).set({ adAssets: AdAssetsSchema.parse({ ...assets, ...(credits ? { credits } : {}), ...(shown ? { shown } : {}) }) }).where(where).returning({ id: v.id });
  // Not saved = this run no longer owns the video: stop before anything is paid for.
  if (saved.length === 0) throw new Error("the render run is no longer current");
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
    // New files, new measurements: the old QA report no longer applies (the retry count stays).
    const autoRetries = QaStateSchema.safeParse(row.qaJson).data?.autoRetries ?? 0;
    const assets = AdAssetsSchema.safeParse(row.adAssets).data;
    const qaJson = { ...(payload.measurements ? { measurements: payload.measurements } : {}), autoRetries };
    await db
      .update(v)
      .set({
        status: "in_review",
        videoUrl: videoRenderKeys(row.code).video,
        renderedAt: now,
        renderId: null,
        error: null,
        updatedAt: now,
        qaJson,
        ...(assets ? { adAssets: { ...assets, credits: payload.footage ?? [], shown: undefined } } : {}),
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

// --- Step 12: QA state on the video ---



/** Everything the QA job needs: the render input parts, measurements and the allowed numbers. */
export async function getVideoForQa(db: ContentDb, videoId: number) {
  const video = await getVideoForRender(db, videoId);
  if (!video) return null;
  const [row] = await db.select({ qaJson: v.qaJson }).from(v).where(eq(v.id, videoId));
  const names = await db
    .select({ name: schema.products.name })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, video.postId));
  return {
    ...video,
    qa: QaStateSchema.safeParse(row?.qaJson ?? {}).data ?? { autoRetries: 0 },
    allowedNumbersText: [video.postTitle, ...names.map((n) => n.name)].join("\n"),
  };
}

export async function saveQaReport(
  db: ContentDb,
  { videoId, report, autoRetries }: { videoId: number; report: QaReport; autoRetries?: number },
): Promise<void> {
  const [row] = await db.select({ qaJson: v.qaJson }).from(v).where(eq(v.id, videoId));
  if (!row) return;
  const prev = QaStateSchema.safeParse(row.qaJson ?? {}).data ?? { autoRetries: 0 };
  const next = QaStateSchema.parse({ ...prev, report: QaReportSchema.parse(report), autoRetries: autoRetries ?? prev.autoRetries });
  await db.update(v).set({ qaJson: next }).where(eq(v.id, videoId));
}

const DUPLICATE_WINDOW_MS = 30 * 86_400_000;

/** Narration of the other videos made in the last 30 days (duplicate check). */
export async function recentVideoNarrations(
  db: ContentDb,
  { excludeVideoId, now }: { excludeVideoId: number; now: Date },
): Promise<{ code: string; text: string }[]> {
  const rows = await db
    .select({ code: v.code, scriptJson: v.scriptJson })
    .from(v)
    .where(and(ne(v.id, excludeVideoId), gte(v.createdAt, new Date(now.getTime() - DUPLICATE_WINDOW_MS))))
    .orderBy(desc(v.createdAt))
    .limit(100);
  return rows.flatMap((r) => {
    const s = VideoScriptSchema.safeParse(r.scriptJson);
    return s.success ? [{ code: r.code, text: s.data.scenes.map((x) => x.narration).join(" ") }] : [];
  });
}
