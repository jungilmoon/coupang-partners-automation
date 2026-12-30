// Step 13: social distribution — token encryption (AES-256-GCM, key SOCIAL_TOKEN_KEY), the
// caption template (disclosure first, no prices) and the social_accounts / social_posts rows.
// No network code: OAuth exchanges live in the web routes and uploads in the worker.
import { MANUAL_SOCIAL_PLATFORMS, SOCIAL_PLATFORMS, schema, type ManualSocialPlatform, type SocialPlatform, type SocialPostStatus } from "@repo/db";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ContentDb } from "./db";
import { DISCLOSURE_TEXT } from "./disclosure";
import { VideoScriptSchema, stockCredits } from "./videos";

// --- Token encryption ---

/** "v1.<iv>.<ciphertext>.<tag>" in base64url. */
export function encryptToken(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), body.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

export function decryptToken(value: string, key: Buffer): string {
  const [v, iv, body, tag] = value.split(".");
  if (v !== "v1" || !iv || !body || !tag) throw new Error("unknown token format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

/** The 32-byte key from SOCIAL_TOKEN_KEY (base64), or null when unset. */
export function socialTokenKeyFromEnv(env: Record<string, string | undefined>): Buffer | null {
  const raw = env.SOCIAL_TOKEN_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("SOCIAL_TOKEN_KEY must be 32 bytes in base64");
  return key;
}

// --- Caption template ---

const YOUTUBE_TITLE_MAX = 100;
const SHORTS_TAG = "#Shorts";
/** YouTube's tag box: 500 characters in all (a tag with a space counts as quoted). */
const YOUTUBE_TAGS_MAX_CHARS = 500;
export const YOUTUBE_KOREAN_TAGS = 15;
export const YOUTUBE_ENGLISH_TAGS = 5;
const FIXED_KOREAN = ["쿠팡파트너스", "캐시픽", "구매가이드"];
const FILL_KOREAN = ["추천", "비교", "쇼핑팁", "추천템", "살림템", "생활꿀템", "리뷰", "쇼츠", "가성비", "꿀팁"];
// No "Coupang" on its own: the Partners guide restricts trademark use, and the agreed tag is the
// Korean 쿠팡파트너스 (until Coupang answers about standalone use).
const FIXED_ENGLISH = ["CashPick", "BuyingGuide", "ProductReview", "KoreaShopping", "ShoppingTips", "Shorts"];

const clean = (s: string) => s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
/** Hashtag form: letters and digits only. */
const hashtag = (s: string) => `#${s.replace(/[^\p{L}\p{N}]/gu, "")}`;

interface ScriptLike {
  hook: string;
  scenes: { kind: "intro" | "product" | "compare" | "summary"; caption: string; narration: string }[];
}

/** 15 Korean + 5 English tags: fixed ones, the topic, every product, the criteria, then fillers. */
export function buildYoutubeTags(script: ScriptLike): string[] {
  const topic = clean(script.scenes.find((s) => s.kind === "intro")?.caption ?? "");
  const core = topic.split(" ").at(-1) ?? "";
  const products = script.scenes.filter((s) => s.kind === "product").map((s) => clean(s.caption));
  const criteria = script.scenes.filter((s) => s.kind === "compare").map((s) => clean(s.caption));
  const korean: string[] = [];
  const add = (list: string[], t: string, max: number) => {
    const tag = clean(t).replace(/[,#]/g, "").slice(0, 30);
    if (tag.length >= 2 && list.length < max && !list.some((x) => x.toLowerCase() === tag.toLowerCase())) list.push(tag);
  };
  // Order matters for YouTube: the topic and 쿠팡파트너스 first.
  for (const t of [topic, ...FIXED_KOREAN, core, ...products, ...criteria, ...(core ? [`${core} 추천`, `${core} 비교`] : []), ...FILL_KOREAN]) {
    add(korean, t, YOUTUBE_KOREAN_TAGS);
  }
  const english: string[] = [];
  const latin = products.flatMap((p) => p.match(/[A-Za-z][A-Za-z0-9]+/g) ?? []);
  for (const t of [...latin, ...FIXED_ENGLISH]) add(english, t, YOUTUBE_ENGLISH_TAGS);
  const tags = [...korean, ...english];
  const size = (list: string[]) => list.reduce((n, t) => n + t.length + (t.includes(" ") ? 2 : 0), 0) + Math.max(0, list.length - 1);
  while (size(tags) > YOUTUBE_TAGS_MAX_CHARS) tags.splice(YOUTUBE_KOREAN_TAGS - 1, 1);
  return tags;
}

/**
 * Title: the hook + #Shorts (≤100). Description: the disclosure on the first line, where the
 * products are (profile link → code, the landing page), the whole script scene by scene, the
 * products shown, then the tags as hashtags. No prices (videos outlive them) and no angle
 * brackets (YouTube rejects them).
 */
/** Coverr's free terms ask for exactly this in each post whose video has its footage: the one address allowed in a "no URL" text. */
export const STOCK_CREDIT = "Videos by Coverr (coverr.co)";
const creditLines = (stock?: boolean) => (stock ? ["", STOCK_CREDIT] : []);

export function buildYoutubeText({ script, code, siteHost, stock }: { script: ScriptLike; code: string; siteHost: string; stock?: boolean }): {
  title: string;
  description: string;
  tags: string[];
} {
  const room = YOUTUBE_TITLE_MAX - SHORTS_TAG.length - 1;
  const h = [...clean(script.hook)];
  const title = `${h.length > room ? h.slice(0, room - 1).join("") + "…" : h.join("")} ${SHORTS_TAG}`;
  const tags = buildYoutubeTags(script);
  const products = script.scenes.filter((s) => s.kind === "product").map((s) => clean(s.caption));
  const description = [
    DISCLOSURE_TEXT,
    "",
    `영상 속 상품은 프로필 링크 → 코드 ${code}`,
    `바로 보기: https://${siteHost}/v/${code}`,
    "",
    "■ 영상 내용",
    ...script.scenes.map((s) => clean(s.narration)),
    "",
    ...(products.length ? ["■ 소개한 상품", ...products.map((p) => `- ${p}`), ""] : []),
    tags.map(hashtag).join(" "),
    ...creditLines(stock),
  ].join("\n");
  return { title, description: description.replace(/[<>]/g, ""), tags };
}

/**
 * Step 13-1e: the channel's comment under a public Short. Links there are not clickable (YouTube,
 * 2023-08), but the address can be copied. Opens with the disclosure; never a price.
 */
export function buildYoutubeComment({ code, siteHost }: { code: string; siteHost: string }): string {
  return [DISCLOSURE_TEXT, "", `영상 속 상품 바로 보기: https://${siteHost}/v/${code}`, `(쇼츠에서는 링크가 눌리지 않아요. 주소를 복사하거나 프로필 링크 → 코드 ${code})`].join("\n");
}

const THREADS_TEXT_MAX = 500;
const THREADS_MAX_TAGS = 10;
const THREADS_TAGS_MAX_CHARS = 200;

/**
 * Step 13-2: the Threads video post. The disclosure first, the hook, where the link is (the reply
 * below, since a video post takes no link attachment) and up to 10 hashtags (13-2b: the topic first,
 * which Threads links; the rest show as text).
 * No price and no URL in the post itself.
 */
export function buildThreadsText({ script, code, stock }: { script: ScriptLike; code: string; stock?: boolean }): string {
  // At most 10 tags and 200 characters, so the hook keeps its room within the 500-character limit.
  const tags = koreanHashtags(script, THREADS_MAX_TAGS, THREADS_TAGS_MAX_CHARS);
  return withHook(script, THREADS_TEXT_MAX, ["", `영상 속 상품은 답글 링크에서 볼 수 있어요(코드 ${code})`, ...(tags.length ? ["", tags.join(" ")] : []), ...creditLines(stock)]);
}

/** The YouTube Korean tags as hashtags, topic first, within a count and a length. */
function koreanHashtags(script: ScriptLike, max: number, maxChars: number): string[] {
  const tags: string[] = [];
  for (const t of buildYoutubeTags(script).filter((x) => !/^[A-Za-z0-9 ]+$/.test(x))) {
    const tag = hashtag(t);
    if (tag.length < 2 || tags.includes(tag) || tags.length >= max) continue;
    if ([...[...tags, tag].join(" ")].length > maxChars) break;
    tags.push(tag);
  }
  return tags;
}

/** The disclosure, the hook (shortened to fit `limit`) and the fixed tail lines. */
function withHook(script: ScriptLike, limit: number, tail: string[]): string {
  const head = `${DISCLOSURE_TEXT}\n\n`;
  const room = limit - [...head].length - [...tail.join("\n")].length - 1;
  const h = [...clean(script.hook)];
  const hook = h.length > room ? h.slice(0, room - 1).join("") + "…" : h.join("");
  return [head + hook, ...tail].join("\n");
}

const INSTAGRAM_CAPTION_MAX = 2200;
const INSTAGRAM_MAX_TAGS = 15; // Instagram allows 30; fewer reads better.
const INSTAGRAM_TAGS_MAX_CHARS = 400;

/**
 * Step 13-3: the Instagram Reels caption. The disclosure first, the hook, the profile-link code
 * (caption links are not clickable on Instagram) and up to 15 hashtags, topic first. No price, no URL.
 */
export function buildInstagramCaption({ script, code, stock }: { script: ScriptLike; code: string; stock?: boolean }): string {
  const tags = koreanHashtags(script, INSTAGRAM_MAX_TAGS, INSTAGRAM_TAGS_MAX_CHARS);
  return withHook(script, INSTAGRAM_CAPTION_MAX, ["", `영상 속 상품은 프로필 링크 → 코드 ${code}`, ...(tags.length ? ["", tags.join(" ")] : []), ...creditLines(stock)]).replace(/[<>]/g, "");
}

/** Step 13-3: our comment under the reel, with the address to copy (comment links are not clickable). */
export function buildInstagramComment({ code, siteHost }: { code: string; siteHost: string }): string {
  return [
    DISCLOSURE_TEXT,
    "",
    `영상 속 상품 바로 보기: https://${siteHost}/v/${code}`,
    `(인스타그램에서는 링크가 눌리지 않아요. 주소를 복사하거나 프로필 링크 → 코드 ${code})`,
  ].join("\n");
}

const KIT_TAGS = 5;
const KIT_TAGS_MAX_CHARS = 120;
const TIKTOK_CAPTION_MAX = 2200;
const NAVER_CLIP_TEXT_MAX = 1000;

/** The upload-kit text for hand posting: disclosure, hook, profile-link code, 5 hashtags. No price, no URL. */
function kitText(script: ScriptLike, code: string, limit: number, stock?: boolean): string {
  const tags = koreanHashtags(script, KIT_TAGS, KIT_TAGS_MAX_CHARS);
  return withHook(script, limit, ["", `영상 속 상품은 프로필 링크 → 코드 ${code}`, ...(tags.length ? ["", tags.join(" ")] : []), ...creditLines(stock)]).replace(/[<>]/g, "");
}

/** Step 13-4: the caption to paste into TikTok (no API: posted by hand from the upload kit). */
export function buildTiktokCaption({ script, code, stock }: { script: ScriptLike; code: string; stock?: boolean }): string {
  return kitText(script, code, TIKTOK_CAPTION_MAX, stock);
}

/** Step 13-4: the description to paste into Naver Clip (no public API). */
export function buildNaverClipText({ script, code, stock }: { script: ScriptLike; code: string; stock?: boolean }): string {
  return kitText(script, code, NAVER_CLIP_TEXT_MAX, stock);
}

const MANUAL_HOSTS: Record<ManualSocialPlatform, string[]> = {
  tiktok: ["tiktok.com"],
  naver_clip: ["naver.com", "naver.me"],
};

/** A post link the operator pasted: https on the platform's own domain (or a subdomain of it). */
export function isManualPostUrl(platform: ManualSocialPlatform, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return MANUAL_HOSTS[platform].some((d) => host === d || host.endsWith(`.${d}`));
}

/** Step 13-2: our reply under the post. Links in Threads text are clickable. */
export function buildThreadsReply({ code, siteHost }: { code: string; siteHost: string }): string {
  return [DISCLOSURE_TEXT, "", `영상 속 상품 바로 보기: https://${siteHost}/v/${code}`].join("\n");
}

// --- Rows ---

const a = schema.socialAccounts;
const p = schema.socialPosts;

export async function saveSocialAccount(
  db: ContentDb,
  {
    platform,
    externalId,
    accountName,
    token,
    expiresAt,
    key,
    now,
  }: { platform: SocialPlatform; externalId: string; accountName: string; token: string; expiresAt: Date | null; key: Buffer; now: Date },
): Promise<void> {
  const values = { externalId, accountName, tokenEnc: encryptToken(token, key), expiresAt, connectedAt: now, updatedAt: now };
  await db.insert(a).values({ platform, ...values }).onConflictDoUpdate({ target: a.platform, set: values });
}

/** The account with its decrypted token (worker only). */
export async function getSocialAccount(db: ContentDb, platform: SocialPlatform, key: Buffer) {
  const [row] = await db.select().from(a).where(eq(a.platform, platform));
  if (!row) return null;
  return { platform, externalId: row.externalId, accountName: row.accountName, expiresAt: row.expiresAt, token: decryptToken(row.tokenEnc, key) };
}

/** A refreshed token for a connected account (keeps the account and its connection time). */
export async function updateSocialAccountToken(
  db: ContentDb,
  { platform, token, expiresAt, key, now }: { platform: SocialPlatform; token: string; expiresAt: Date | null; key: Buffer; now: Date },
): Promise<void> {
  await db.update(a).set({ tokenEnc: encryptToken(token, key), expiresAt, updatedAt: now }).where(eq(a.platform, platform));
}

/** For the admin: no tokens. */
export async function listSocialAccounts(db: ContentDb) {
  return db
    .select({ platform: a.platform, externalId: a.externalId, accountName: a.accountName, expiresAt: a.expiresAt, connectedAt: a.connectedAt })
    .from(a)
    .orderBy(a.platform);
}

export async function deleteSocialAccount(db: ContentDb, platform: SocialPlatform): Promise<void> {
  await db.delete(a).where(eq(a.platform, platform));
}

export async function createSocialPost(
  db: ContentDb,
  {
    videoId,
    platform,
    visibility,
    title,
    caption,
    tags,
    now,
  }: { videoId: number; platform: SocialPlatform; visibility: "private" | "public"; title: string | null; caption: string; tags: string[]; now: Date },
): Promise<number> {
  const [row] = await db
    .insert(p)
    .values({ videoId, platform, visibility, title, caption, tags, status: "queued", createdAt: now })
    .returning({ id: p.id });
  return row!.id;
}

export async function updateSocialPost(
  db: ContentDb,
  id: number,
  patch: {
    status: SocialPostStatus;
    externalId?: string;
    url?: string;
    commentId?: string | null;
    error?: string | null;
    publishedAt?: Date;
    title?: string | null;
    caption?: string;
    tags?: string[];
  },
): Promise<void> {
  await db.update(p).set(patch).where(eq(p.id, id));
}

export async function listSocialPosts(db: ContentDb, videoId: number) {
  return db
    .select({
      id: p.id,
      platform: p.platform,
      visibility: p.visibility,
      status: p.status,
      url: p.url,
      error: p.error,
      createdAt: p.createdAt,
      publishedAt: p.publishedAt,
    })
    .from(p)
    .where(eq(p.videoId, videoId))
    .orderBy(desc(p.createdAt), desc(p.id));
}

/** An upload already in flight for this video and platform (so a second click does not double it). */
export async function hasActiveSocialPost(db: ContentDb, videoId: number, platform: SocialPlatform): Promise<boolean> {
  const rows = await db
    .select({ id: p.id, status: p.status })
    .from(p)
    .where(and(eq(p.videoId, videoId), eq(p.platform, platform)));
  return rows.some((r) => r.status === "queued" || r.status === "uploading");
}

/** What the upload job needs: the row and its rendered video. */
export async function getSocialPostForUpload(db: ContentDb, id: number) {
  if (!Number.isInteger(id)) return null;
  const [row] = await db
    .select({ post: p, code: schema.videos.code, videoStatus: schema.videos.status, videoKey: schema.videos.videoUrl })
    .from(p)
    .innerJoin(schema.videos, eq(schema.videos.id, p.videoId))
    .where(eq(p.id, id));
  if (!row) return null;
  return { ...row.post, code: row.code, videoStatus: row.videoStatus, videoKey: row.videoKey };
}

/** A public upload makes the video "distributed" (its script is then locked). */
export async function markVideoDistributed(db: ContentDb, videoId: number, now: Date): Promise<void> {
  await db
    .update(schema.videos)
    .set({ status: "distributed", updatedAt: now })
    .where(and(eq(schema.videos.id, videoId), eq(schema.videos.status, "in_review")));
}

/** A public upload of this video already went out (a second one would be a duplicate post). */
export async function hasPublicSocialPost(db: ContentDb, videoId: number, platform: SocialPlatform): Promise<boolean> {
  const rows = await db
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.videoId, videoId), eq(p.platform, platform), eq(p.visibility, "public"), eq(p.status, "published")));
  return rows.length > 0;
}

/**
 * Something of this video is up on the platform (private included): no second upload there
 * (operator decision 2026-12-20). `exceptId` leaves out the row being uploaded right now.
 * Failed and deleted posts do not count, so those can be uploaded again.
 */
export async function hasPublishedSocialPost(
  db: ContentDb,
  videoId: number,
  platform: SocialPlatform,
  { exceptId }: { exceptId?: number } = {},
): Promise<boolean> {
  const rows = await db
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.videoId, videoId), eq(p.platform, platform), eq(p.status, "published")));
  return rows.some((r) => r.id !== exceptId);
}

// --- Upload kit (13-4): TikTok and Naver Clip are posted by hand and only recorded here ---

const isManual = (platform: string): platform is ManualSocialPlatform => (MANUAL_SOCIAL_PLATFORMS as readonly string[]).includes(platform);

/**
 * "올렸어요": records a post the operator made by hand. One published record per platform and
 * video; like any public post it makes the video "distributed".
 */
export async function recordManualPost(
  db: ContentDb,
  { videoId, platform, url, caption, now }: { videoId: number; platform: ManualSocialPlatform; url: string | null; caption: string; now: Date },
): Promise<number> {
  if (!isManual(platform)) throw new Error("직접 올리는 플랫폼(틱톡, 네이버 클립)만 기록할 수 있습니다.");
  if (url !== null && !isManualPostUrl(platform, url)) throw new Error("게시물 주소가 올바르지 않습니다.");
  if (await hasPublicSocialPost(db, videoId, platform)) throw new Error("이미 올렸다고 기록된 영상입니다. 먼저 기록을 지우세요.");
  const [row] = await db
    .insert(p)
    .values({ videoId, platform, visibility: "public", title: null, caption, tags: [], status: "published", url, createdAt: now, publishedAt: now })
    .returning({ id: p.id });
  await markVideoDistributed(db, videoId, now);
  return row!.id;
}

/** "기록 지우기": removes a hand-made record (never an API upload). Returns whether one was removed. */
export async function deleteManualPost(db: ContentDb, id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  const rows = await db
    .delete(p)
    .where(and(eq(p.id, id), inArray(p.platform, [...MANUAL_SOCIAL_PLATFORMS])))
    .returning({ id: p.id });
  return rows.length > 0;
}

export type DistributionCell = { id: number; status: SocialPostStatus; url: string | null; visibility: string } | null;

/**
 * The /admin/distribution table: rendered videos (in review or distributed) newest first, with the
 * latest post per platform (all five).
 */
export async function listDistribution(db: ContentDb, { limit = 50 }: { limit?: number } = {}) {
  const v = schema.videos;
  const videos = await db
    .select({ videoId: v.id, code: v.code, status: v.status, createdAt: v.createdAt, postTitle: schema.posts.title, scriptJson: v.scriptJson, adAssets: v.adAssets })
    .from(v)
    .innerJoin(schema.posts, eq(schema.posts.id, v.postId))
    .where(and(inArray(v.status, ["in_review", "distributed"]), isNotNull(v.videoUrl)))
    .orderBy(desc(v.createdAt), desc(v.id))
    .limit(limit);
  const posts = videos.length
    ? await db
        .select({ id: p.id, videoId: p.videoId, platform: p.platform, status: p.status, url: p.url, visibility: p.visibility })
        .from(p)
        .where(inArray(
          p.videoId,
          videos.map((x) => x.videoId),
        ))
        .orderBy(desc(p.createdAt), desc(p.id))
    : [];
  return videos.map(({ scriptJson, adAssets, ...video }) => {
    const platforms = Object.fromEntries(SOCIAL_PLATFORMS.map((pl) => [pl, null])) as Record<SocialPlatform, DistributionCell>;
    for (const post of posts) {
      if (post.videoId !== video.videoId || platforms[post.platform]) continue;
      platforms[post.platform] = { id: post.id, status: post.status, url: post.url, visibility: post.visibility };
    }
    const parsed = VideoScriptSchema.safeParse(scriptJson);
    return { ...video, script: parsed.success ? parsed.data : null, stock: stockCredits(adAssets).length > 0, platforms };
  });
}
