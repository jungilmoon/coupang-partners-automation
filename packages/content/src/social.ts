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

/** Hashtag from a topic: letters and digits only. */
const hashtag = (s: string) => `#${s.replace(/[^\p{L}\p{N}]/gu, "")}`;

/**
 * Title: the hook + #Shorts (≤100). Description: the disclosure on the first line, then where the
 * products are (profile link → code, the landing page), then hashtags. No prices (videos outlive
 * them) and no angle brackets (YouTube rejects them).
 */
export function buildYoutubeText({ hook, code, siteHost, topic }: { hook: string; code: string; siteHost: string; topic: string }): {
  title: string;
  description: string;
} {
  const clean = (s: string) => s.replace(/[<>]/g, "").trim();
  const room = YOUTUBE_TITLE_MAX - SHORTS_TAG.length - 1;
  const h = [...clean(hook)];
  const title = `${h.length > room ? h.slice(0, room - 1).join("") + "…" : h.join("")} ${SHORTS_TAG}`;
  const tags = [hashtag(topic), "#캐시픽", "#구매가이드", SHORTS_TAG].filter((t, i, a) => t.length > 1 && a.indexOf(t) === i);
  const description = [
    DISCLOSURE_TEXT,
    "",
    `영상 속 상품은 프로필 링크 → 코드 ${code}`,
    `바로 보기: https://${siteHost}/v/${code}`,
    "",
    tags.join(" "),
  ].join("\n");
  return { title, description: clean(description) };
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
    now,
  }: { videoId: number; platform: SocialPlatform; visibility: "private" | "public"; title: string | null; caption: string; now: Date },
): Promise<number> {
  const [row] = await db
    .insert(p)
    .values({ videoId, platform, visibility, title, caption, status: "queued", createdAt: now })
    .returning({ id: p.id });
  return row!.id;
}

export async function updateSocialPost(
  db: ContentDb,
  id: number,
  patch: { status: SocialPostStatus; externalId?: string; url?: string; error?: string | null; publishedAt?: Date },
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
