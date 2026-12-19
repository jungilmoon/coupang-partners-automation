// Step 13: social distribution — token encryption (AES-256-GCM, key SOCIAL_TOKEN_KEY), the
// caption template (disclosure first, no prices) and the social_accounts / social_posts rows.
// No network code: OAuth exchanges live in the web routes and uploads in the worker.
import { schema, type SocialPlatform, type SocialPostStatus } from "@repo/db";
import { and, desc, eq } from "drizzle-orm";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ContentDb } from "./db";
import { DISCLOSURE_TEXT } from "./disclosure";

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
export function buildYoutubeText({ script, code, siteHost }: { script: ScriptLike; code: string; siteHost: string }): {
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
export function buildThreadsText({ script, code }: { script: ScriptLike; code: string }): string {
  // At most 10 tags and 200 characters, so the hook keeps its room within the 500-character limit.
  const tags = koreanHashtags(script, THREADS_MAX_TAGS, THREADS_TAGS_MAX_CHARS);
  return withHook(script, THREADS_TEXT_MAX, ["", `영상 속 상품은 답글 링크에서 볼 수 있어요(코드 ${code})`, ...(tags.length ? ["", tags.join(" ")] : [])]);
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
export function buildInstagramCaption({ script, code }: { script: ScriptLike; code: string }): string {
  const tags = koreanHashtags(script, INSTAGRAM_MAX_TAGS, INSTAGRAM_TAGS_MAX_CHARS);
  return withHook(script, INSTAGRAM_CAPTION_MAX, ["", `영상 속 상품은 프로필 링크 → 코드 ${code}`, ...(tags.length ? ["", tags.join(" ")] : [])]).replace(/[<>]/g, "");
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
