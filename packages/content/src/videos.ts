// Step 11: short-form video scripts and the /v landing data. This module has no network code: the
// LLM call lives in @repo/video and runs in the worker. A script names products only by productId
// and never carries prices — a video is permanent while prices change, so amounts are rejected.
import { shownFootage } from "./stock-library";
import { schema, type VideoStatus } from "@repo/db";
import { and, asc, count, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { checkForbiddenWords, extractNumbers, hasMoney } from "./checks";
import type { ContentDb } from "./db";
import { ReferenceAnalysisSchema, kstDayStart } from "./references";
import { isCoupangImageUrl } from "./coupang-image";
import { AD_SHOTS, AdAssetsSchema, AdPlanSchema, type AdAssets } from "./video-ad";
import { QaStateSchema } from "./video-qa";
import { isAdStyle, isVideoStyle, type VideoStyle } from "./video-style";

/** No 0/O, 1/I/L: the code is read aloud and typed from a phone. */
export const VIDEO_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const VIDEO_CODE_LENGTH = 3;

export function generateVideoCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < VIDEO_CODE_LENGTH; i++) {
    const idx = Math.min(VIDEO_CODE_ALPHABET.length - 1, Math.floor(random() * VIDEO_CODE_ALPHABET.length));
    code += VIDEO_CODE_ALPHABET[idx];
  }
  return code;
}

/** " k7p " → "K7P"; anything that cannot be a code → null. */
export function normalizeVideoCode(input: string): string | null {
  const code = input.trim().toUpperCase();
  if ([...code].length !== VIDEO_CODE_LENGTH) return null;
  for (const ch of code) if (!VIDEO_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export const VIDEO_SCENE_KINDS = ["intro", "product", "compare", "summary"] as const;

const text = (max: number) => z.string().trim().min(1).max(max);

export const VideoSceneSchema = z
  .strictObject({
    kind: z.enum(VIDEO_SCENE_KINDS),
    productId: z.number().int().positive().optional(),
    narration: text(120),
    caption: text(24),
  })
  .refine((s) => (s.kind === "product") === (s.productId !== undefined), {
    message: "product scenes need a productId; other scenes must not have one",
    path: ["productId"],
  });

/**
 * The LLM's script. Disclosure (first 3s) and the closing "프로필 링크 → 코드" scene are added by the
 * video template, not the script. No price or number fields.
 */
export const VideoScriptSchema = z.strictObject({
  hook: text(40),
  scenes: z.array(VideoSceneSchema).min(5).max(7),
  /** Ad-style videos only: what footage each scene looks for (never shown as text). */
  ad: AdPlanSchema.optional(),
});
export type VideoScript = z.infer<typeof VideoScriptSchema>;
export type VideoScene = z.infer<typeof VideoSceneSchema>;

/** Narration budget before TTS; the template adds the disclosure and code scenes around it. */
export const VIDEO_SCRIPT_MAX_SEC = 50;
/** Narration speed sent to Google TTS (operator request 2026-12-18: 1.5x, pitch unchanged). */
export const TTS_SPEAKING_RATE = 1.5;
/** Orus at 1.0x reads about 5.5 non-space characters per second (measured 2026-12-17). */
const BASE_CHARS_PER_SEC = 5.5;
export const NARRATION_CHARS_PER_SEC = BASE_CHARS_PER_SEC * TTS_SPEAKING_RATE;

export function estimateNarrationSec(script: VideoScript): number {
  const chars = script.scenes.reduce((n, s) => n + [...s.narration.replace(/\s+/g, "")].length, 0);
  return Math.round((chars / NARRATION_CHARS_PER_SEC) * 10) / 10;
}

export interface VideoReferenceFormat {
  hookType: string;
  sceneCount: number;
  avgCutSec: number;
  subtitleStyle: string;
  cta: string;
}

export interface VideoScriptInput {
  post: { id: number; title: string; summary: string; criteria: { name: string; description: string }[] };
  /** bestFor/pros are the guide's own words for the product (used by the free script assembly). */
  products: { productId: number; name: string; isRocket: boolean; bestFor?: string; pros?: string[] }[];
  references: VideoReferenceFormat[];
}

export class VideoScriptError extends Error {
  readonly issues: string[];
  constructor(issues: string | string[]) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(`Invalid video script: ${list.join("; ")}`);
    this.issues = list;
    this.name = "VideoScriptError";
  }
}

export class VideoStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoStateError";
  }
}

const scriptText = (s: VideoScript) => [s.hook, ...s.scenes.flatMap((x) => [x.narration, x.caption])].join("\n");

/** Schema plus: known products only, every product shown, length budget, no prices, no invented numbers. */
export function validateVideoScript(raw: unknown, input: VideoScriptInput): VideoScript {
  const parsed = VideoScriptSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VideoScriptError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const script = parsed.data;
  const issues: string[] = [];

  const known = new Set(input.products.map((p) => p.productId));
  const shown = new Set<number>();
  for (const s of script.scenes) {
    if (s.productId === undefined) continue;
    if (!known.has(s.productId)) issues.push(`unknown productId ${s.productId}`);
    shown.add(s.productId);
  }
  for (const id of known) if (!shown.has(id)) issues.push(`missing productId ${id}`);

  const sec = estimateNarrationSec(script);
  if (sec > VIDEO_SCRIPT_MAX_SEC) issues.push(`내레이션이 너무 깁니다(약 ${sec}초, 최대 ${VIDEO_SCRIPT_MAX_SEC}초).`);

  const body = scriptText(script);
  if (hasMoney(body)) {
    issues.push("영상에는 가격을 넣지 않습니다(가격은 바뀌지만 영상은 남습니다).");
  }
  const allowed = new Set(extractNumbers([input.post.title, ...input.products.map((p) => p.name)].join("\n")));
  const unknown = [...new Set(extractNumbers(body))].filter((n) => !allowed.has(n));
  for (const n of unknown) issues.push(`입력에 없는 숫자 ${n.toLocaleString("ko-KR")}이 들어 있습니다.`);

  issues.push(...checkForbiddenWords(body).issues);
  if (issues.length > 0) throw new VideoScriptError(issues);
  return script;
}

const REFERENCE_LIMIT = 3;

/**
 * Switches one video between plan A and plan B (or back to the classic look). The script and voice
 * stay; the next render uses the new style. An ad style needs an ad script (with a shot list).
 */
export async function setVideoStyle(db: ContentDb, { videoId, style, now }: { videoId: number; style: VideoStyle; now: Date }): Promise<void> {
  if (!isVideoStyle(style)) throw new VideoStateError("알 수 없는 영상 방식입니다.");
  const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId));
  if (!row) throw new VideoStateError("영상을 찾을 수 없습니다.");
  if (row.status === "rendering" || row.status === "distributed") throw new VideoStateError("렌더링 중이거나 배포된 영상은 방식을 바꿀 수 없습니다.");
  if (isAdStyle(style) && !VideoScriptSchema.safeParse(row.scriptJson).data?.ad?.shots) {
    throw new VideoStateError("이 영상의 대본에는 광고형 장면 지시가 없습니다. 영상 화면에서 A안이나 B안으로 대본을 다시 만드세요.");
  }
  await db.update(schema.videos).set({ style, updatedAt: now }).where(eq(schema.videos.id, videoId));
}

/** Facts for the script: a published post, its products (no prices) and recent reference formats. */
export async function loadVideoScriptInput(db: ContentDb, postId: number): Promise<VideoScriptInput | null> {
  const [post] = await db
    .select()
    .from(schema.posts)
    .where(and(eq(schema.posts.id, postId), eq(schema.posts.status, "published")));
  if (!post) return null;
  const body = (post.bodyJson ?? {}) as { summary?: unknown; criteria?: unknown; products?: unknown };
  const criteria = Array.isArray(body.criteria)
    ? body.criteria
        .filter((c): c is { name: string; description: string } => typeof c?.name === "string" && typeof c?.description === "string")
        .map((c) => ({ name: c.name, description: c.description }))
    : [];

  const rows = await db
    .select({ productId: schema.products.id, name: schema.products.name, isRocket: schema.products.isRocket })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(schema.postProducts.rank));
  const guide = new Map<number, { bestFor?: string; pros?: string[] }>();
  if (Array.isArray(body.products)) {
    for (const g of body.products as { productId?: unknown; bestFor?: unknown; pros?: unknown }[]) {
      if (typeof g?.productId !== "number") continue;
      guide.set(g.productId, {
        bestFor: typeof g.bestFor === "string" ? g.bestFor : undefined,
        pros: Array.isArray(g.pros) ? g.pros.filter((x): x is string => typeof x === "string") : undefined,
      });
    }
  }
  const products = rows.map((r) => ({ ...r, ...guide.get(r.productId) }));

  const refs = await db
    .select({ analysis: schema.videoReferences.analysis })
    .from(schema.videoReferences)
    .where(eq(schema.videoReferences.status, "analyzed"))
    .orderBy(desc(schema.videoReferences.analyzedAt), desc(schema.videoReferences.id))
    .limit(20);
  const references: VideoReferenceFormat[] = [];
  for (const r of refs) {
    const a = ReferenceAnalysisSchema.safeParse(r.analysis);
    if (!a.success) continue;
    const { hookType, sceneCount, avgCutSec, subtitleStyle, cta } = a.data;
    references.push({ hookType, sceneCount, avgCutSec, subtitleStyle, cta });
    if (references.length >= REFERENCE_LIMIT) break;
  }

  return {
    post: { id: post.id, title: post.title, summary: typeof body.summary === "string" ? body.summary : "", criteria },
    products,
    references,
  };
}

const v = schema.videos;
/** A video in review can get a new script (it is not distributed yet); rendering/distributed cannot. */
const REWRITABLE: readonly VideoStatus[] = ["script", "failed", "in_review"];
export const isScriptRewritable = (status: VideoStatus) => REWRITABLE.includes(status);
const CODE_ATTEMPTS = 20;
/** llm_model of a ready-made ad script (no LLM call). */
export const AD_BACKUP_MODEL = "ad-backup";

/** Stores a script: a new video gets a fresh code; a script/failed video is rewritten in place. */
/** Step 14: the hook's origin, so hook types can be compared once there is more than one. */
const hookTypeOf = (model: string) => (model === "guide-assembly" || model === AD_BACKUP_MODEL ? "assembled" : "llm");

export async function saveVideoScript(
  db: ContentDb,
  {
    postId,
    script,
    model,
    now,
    style = "classic",
    random = Math.random,
  }: { postId: number; script: VideoScript; model: string; now: Date; style?: VideoStyle; random?: () => number },
): Promise<{ videoId: number; code: string; created: boolean }> {
  const [existing] = await db.select().from(v).where(eq(v.postId, postId));
  if (existing) {
    if (!REWRITABLE.includes(existing.status)) {
      throw new VideoStateError("렌더링 중이거나 배포된 영상은 대본을 다시 만들 수 없습니다.");
    }
    // The old MP4 stays public, so its footage credits do too; the hash matches no plan, so nothing else is reused.
    const credits = existing.videoUrl ? stockCredits(existing.adAssets) : [];
    const shown = existing.videoUrl ? shownFootage(existing.adAssets).slice(0, AD_SHOTS) : [];
    const adAssets: AdAssets | null = credits.length || shown.length ? { planHash: "0".repeat(16), footage: Array.from({ length: AD_SHOTS }, () => null), clipScene: null, credits, shown } : null;
    await db
      .update(v)
      // A new script makes the old narration wrong: drop it (the R2 object is overwritten later).
      // The old MP4 stays until a new render replaces it; its QA report no longer applies.
      .set({ scriptJson: script, llmModel: model, hookType: hookTypeOf(model), error: null, status: "script", updatedAt: now, voiceUrl: null, voiceJson: null, durationSec: null, qaJson: null, style, adAssets })
      .where(eq(v.id, existing.id));
    return { videoId: existing.id, code: existing.code, created: false };
  }
  for (let i = 0; i < CODE_ATTEMPTS; i++) {
    const code = generateVideoCode(random);
    const [row] = await db
      .insert(v)
      .values({ postId, code, scriptJson: script, llmModel: model, hookType: hookTypeOf(model), status: "script", createdAt: now, updatedAt: now, style })
      .onConflictDoNothing({ target: v.code })
      .returning({ id: v.id });
    if (row) return { videoId: row.id, code, created: true };
  }
  throw new VideoStateError("영상 코드를 만들지 못했습니다. 다시 시도하세요.");
}

/**
 * Records a failed script run on an existing video (a first-time failure only shows in jobs).
 * A rendering or distributed video is never touched: its old script is still the right one.
 * Returns true when a video was marked (it is then hidden from /v and /links).
 */
export async function markVideoFailed(db: ContentDb, postId: number, error: string): Promise<boolean> {
  const rows = await db.update(v).set({ status: "failed", error }).where(and(eq(v.postId, postId), inArray(v.status, [...REWRITABLE]))).returning({ id: v.id });
  return rows.length > 0;
}

export interface PublicVideo {
  code: string;
  postId: number;
  postSlug: string;
  postTitle: string;
  createdAt: Date;
  /** The MP4 and thumbnails exist in R2 (step 11-3b): /v uses the share image. */
  rendered: boolean;
  /** The public YouTube Short of this video, for the /links player (null until it is public). */
  youtubeId: string | null;
}

const publicColumns = {
  code: v.code,
  postId: schema.posts.id,
  postSlug: schema.posts.slug,
  postTitle: schema.posts.title,
  createdAt: v.createdAt,
  rendered: sql<boolean>`${v.videoUrl} is not null`,
  youtubeId: sql<string | null>`(select sp.external_id from social_posts sp where sp.video_id = ${v.id} and sp.platform = 'youtube' and sp.visibility = 'public' and sp.status = 'published' and sp.external_id is not null order by sp.published_at desc nulls last, sp.id desc limit 1)`,
};
const publicWhere = and(eq(schema.posts.status, "published"), eq(schema.posts.type, "guide"), ne(v.status, "failed"));

/** The stock clips in the finished MP4 (videos.ad_assets). */
export const stockCredits = (adAssets: unknown) => AdAssetsSchema.safeParse(adAssets).data?.credits ?? [];

export async function getPublicVideo(
  db: ContentDb,
  code: string,
): Promise<(PublicVideo & { /** The products the video shows (an ad shows one). */ productIds: number[]; /** Stock footage in the video. */ footage: { page: string; title: string }[] }) | null> {
  const normalized = normalizeVideoCode(code);
  if (!normalized) return null;
  const [row] = await db
    .select({ ...publicColumns, script: v.scriptJson, adAssets: v.adAssets })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(and(eq(v.code, normalized), publicWhere));
  if (!row) return null;
  const { script, adAssets, ...video } = row;
  const scenes = VideoScriptSchema.safeParse(script).data?.scenes ?? [];
  const credits = video.rendered ? stockCredits(adAssets) : [];
  const footage = [...new Map(credits.map((c) => [c.page, c])).values()];
  return { ...video, productIds: scenes.flatMap((s) => (s.productId === undefined ? [] : [s.productId])), footage };
}

export async function listPublicVideos(db: ContentDb, { limit = 50 }: { limit?: number } = {}): Promise<PublicVideo[]> {
  return db
    .select(publicColumns)
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(publicWhere)
    .orderBy(desc(v.createdAt), desc(v.id))
    .limit(limit);
}

export async function listAdminVideos(db: ContentDb) {
  const rows = await db
    .select({
      qaJson: v.qaJson,
      id: v.id,
      code: v.code,
      status: v.status,
      error: v.error,
      postId: v.postId,
      postTitle: schema.posts.title,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .orderBy(desc(v.createdAt), desc(v.id));
  // Step 12: the QA verdict next to the stage, so a finished video shows whether it passed.
  return rows.map(({ qaJson, ...r }) => ({ ...r, qaVerdict: QaStateSchema.safeParse(qaJson ?? {}).data?.report?.verdict ?? null }));
}

export async function getAdminVideo(db: ContentDb, id: number) {
  if (!Number.isInteger(id)) return null;
  const [row] = await db
    .select({ video: v, postTitle: schema.posts.title, postSlug: schema.posts.slug })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(eq(v.id, id));
  if (!row) return null;
  const parsed = VideoScriptSchema.safeParse(row.video.scriptJson);
  const products = await db
    .select({
      productId: schema.products.id,
      name: schema.products.name,
      // Step 11-3d: whether a Coupang image exists and whether it is blinded for videos.
      imageUrl: schema.products.imageUrl,
      videoImageOptOut: schema.products.videoImageOptOut,
    })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, row.video.postId))
    .orderBy(asc(schema.postProducts.rank));
  return {
    // hasImage = an image the renderer will actually accept (a Coupang API image URL).
    products: products.map(({ imageUrl, ...p }) => ({ ...p, hasImage: imageUrl !== null && isCoupangImageUrl(imageUrl) })),
    id: row.video.id,
    code: row.video.code,
    status: row.video.status,
    error: row.video.error,
    llmModel: row.video.llmModel,
    style: isVideoStyle(row.video.style) ? row.video.style : ("classic" as const),
    postId: row.video.postId,
    postTitle: row.postTitle,
    postSlug: row.postSlug,
    script: parsed.success ? parsed.data : null,
    voice: VideoVoiceSchema.safeParse(row.video.voiceJson).data ?? null,
    voiceKey: row.video.voiceUrl,
    videoKey: row.video.videoUrl,
    /** The MP4 has stock footage: the posts carry its credit. */
    stock: stockCredits(row.video.adAssets).length > 0,
    renderedAt: row.video.renderedAt,
    // Step 12: measurements and QA report (null before the first render).
    qa: row.video.qaJson ? (QaStateSchema.safeParse(row.video.qaJson).data ?? null) : null,
    createdAt: row.video.createdAt,
    updatedAt: row.video.updatedAt,
  };
}

/** Published posts for the "make a script" picker, with their video's status (null = none yet). */
export async function listVideoCandidatePosts(db: ContentDb) {
  const posts = await db
    .select({ id: schema.posts.id, title: schema.posts.title, publishedAt: schema.posts.publishedAt })
    .from(schema.posts)
    .where(eq(schema.posts.status, "published"))
    .orderBy(desc(schema.posts.publishedAt), desc(schema.posts.id));
  const ids = posts.map((p) => p.id);
  const vids = ids.length
    ? await db.select({ postId: v.postId, status: v.status }).from(v).where(inArray(v.postId, ids))
    : [];
  const status = new Map(vids.map((x) => [x.postId, x.status]));
  return posts.map((p) => ({ ...p, videoStatus: status.get(p.id) ?? null }));
}

// --- Step 11-2: narration (Google Cloud TTS free tier), stored in R2 ---

/** Narration must leave room for the template's closing code scene within 60 seconds. */
export const VIDEO_VOICE_MAX_MS = 55_000;
/** One call per scene (at most 120 characters): 2,000 calls ≤ 240k characters, a quarter of the 1M free tier. */
export const TTS_DAILY_CALL_LIMIT = 150;
export const TTS_MONTHLY_CALL_LIMIT = 2_000;
export const TTS_PROVIDER = "google-tts";
export const DEFAULT_TTS_VOICE = "ko-KR-Chirp3-HD-Orus";

export const VideoVoiceSchema = z.strictObject({
  voice: z.string().min(1),
  sampleRate: z.number().int().positive(),
  totalMs: z.number().int().positive(),
  scenes: z
    .array(z.strictObject({ index: z.number().int().min(0), startMs: z.number().int().min(0), durationMs: z.number().int().positive() }))
    .min(1),
  /** Ad scripts: the fixed closing line (AD_OUTRO_TEXT), read over the last screen after totalMs. */
  outro: z.strictObject({ startMs: z.number().int().positive(), durationMs: z.number().int().positive() }).optional(),
});
export type VideoVoice = z.infer<typeof VideoVoiceSchema>;

export const videoVoiceKey = (video: { id: number; code: string }) => `videos/${video.code}/voice.wav`;

const KST_OFFSET_MS = 9 * 3_600_000;
/** Start of the current KST calendar month, as a UTC instant. */
export function kstMonthStart(now: Date): Date {
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), 1) - KST_OFFSET_MS);
}

export async function ttsUsage(db: ContentDb, now: Date): Promise<{ today: number; month: number }> {
  const u = schema.apiUsage;
  const since = async (from: Date) => {
    const [row] = await db.select({ n: count() }).from(u).where(and(eq(u.provider, TTS_PROVIDER), gte(u.calledAt, from)));
    return Number(row?.n ?? 0);
  };
  return { today: await since(kstDayStart(now)), month: await since(kstMonthStart(now)) };
}

export async function getVideoForVoice(db: ContentDb, videoId: number) {
  if (!Number.isInteger(videoId)) return null;
  const [row] = await db.select().from(v).where(eq(v.id, videoId));
  if (!row) return null;
  const parsed = VideoScriptSchema.safeParse(row.scriptJson);
  return { id: row.id, code: row.code, postId: row.postId, status: row.status, script: parsed.success ? parsed.data : null };
}

/** Stores the narration's R2 key and per-scene timing on a script-stage video. */
export async function saveVideoVoice(
  db: ContentDb,
  { videoId, key, voice, now }: { videoId: number; key: string; voice: VideoVoice; now: Date },
): Promise<void> {
  const parsed = VideoVoiceSchema.parse(voice);
  const video = await getVideoForVoice(db, videoId);
  if (!video) throw new VideoStateError("영상을 찾을 수 없습니다.");
  if (video.status !== "script") throw new VideoStateError("대본 단계의 영상만 음성을 새로 만들 수 있습니다.");
  if (!video.script || video.script.scenes.length !== parsed.scenes.length) {
    throw new VideoStateError("음성 장면 수가 대본과 맞지 않습니다. 대본이 바뀌었으면 음성을 다시 만드세요.");
  }
  if (parsed.totalMs > VIDEO_VOICE_MAX_MS) {
    throw new VideoStateError(`내레이션이 ${Math.round(parsed.totalMs / 100) / 10}초로 너무 깁니다(최대 ${VIDEO_VOICE_MAX_MS / 1000}초).`);
  }
  await db
    .update(v)
    .set({ voiceUrl: key, voiceJson: parsed, durationSec: Math.ceil(parsed.totalMs / 1000), error: null, updatedAt: now })
    .where(eq(v.id, videoId));
}

/** Records why a step failed without changing the stage (the script is still good). */
export async function setVideoError(db: ContentDb, videoId: number, error: string): Promise<void> {
  await db.update(v).set({ error }).where(eq(v.id, videoId));
}
