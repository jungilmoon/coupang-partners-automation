// Step 13: social distribution helpers — token encryption, the caption template, and the
// social_accounts / social_posts rows.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { DISCLOSURE_TEXT } from "./disclosure";
import {
  buildYoutubeText,
  createSocialPost,
  decryptToken,
  encryptToken,
  getSocialAccount,
  hasPublicSocialPost,
  listSocialAccounts,
  listSocialPosts,
  saveSocialAccount,
  socialTokenKeyFromEnv,
  updateSocialPost,
} from "./social";
import { saveVideoScript } from "./videos";

const KEY = randomBytes(32);
const NOW = new Date("2026-12-19T03:00:00Z");

describe("token encryption", () => {
  it("round-trips and never contains the plain token", () => {
    const enc = encryptToken("1//refresh-token-abc", KEY);
    expect(enc).not.toContain("refresh-token");
    expect(decryptToken(enc, KEY)).toBe("1//refresh-token-abc");
    expect(encryptToken("same", KEY)).not.toBe(encryptToken("same", KEY));
  });

  it("refuses a wrong key or a tampered value", () => {
    const enc = encryptToken("secret", KEY);
    expect(() => decryptToken(enc, randomBytes(32))).toThrow();
    const parts = enc.split(".");
    parts[2] = Buffer.from("x").toString("base64url");
    expect(() => decryptToken(parts.join("."), KEY)).toThrow();
  });

  it("reads a 32-byte key from SOCIAL_TOKEN_KEY (base64) and rejects anything else", () => {
    expect(socialTokenKeyFromEnv({ SOCIAL_TOKEN_KEY: KEY.toString("base64") })?.equals(KEY)).toBe(true);
    expect(socialTokenKeyFromEnv({})).toBeNull();
    expect(() => socialTokenKeyFromEnv({ SOCIAL_TOKEN_KEY: "short" })).toThrow();
  });
});

describe("YouTube title and description", () => {
  const t = buildYoutubeText({ hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요", code: "9TJ", siteHost: "cashpick.kr", topic: "위생장갑" });

  it("puts the disclosure on the first line, then the profile link and code, then the landing", () => {
    const lines = t.description.split("\n");
    expect(lines[0]).toBe(DISCLOSURE_TEXT);
    expect(t.description).toContain("프로필 링크 → 코드 9TJ");
    expect(t.description).toContain("cashpick.kr/v/9TJ");
    expect(t.description).toMatch(/#위생장갑/);
  });

  it("keeps the title within 100 characters with #Shorts, and has no price", () => {
    expect(t.title.endsWith("#Shorts")).toBe(true);
    expect([...t.title].length).toBeLessThanOrEqual(100);
    const long = buildYoutubeText({ hook: "가".repeat(120), code: "9TJ", siteHost: "cashpick.kr", topic: "x" });
    expect([...long.title].length).toBeLessThanOrEqual(100);
    expect(`${t.title}\n${t.description}`).not.toMatch(/\d+\s*원/);
    expect(t.description).not.toMatch(/[<>]/);
  });
});

describe("social accounts and posts", () => {
  let db: Awaited<ReturnType<typeof makeDb>>;
  const makeDb = async () => {
    const d = drizzle({ client: new PGlite(), schema });
    await migrate(d, { migrationsFolder: fileURLToPath(new URL("../../db/drizzle", import.meta.url)) });
    return d;
  };
  beforeEach(async () => {
    db = await makeDb();
    await seed(db, { now: NOW });
  });

  it("stores one encrypted account per platform and lists them without tokens", async () => {
    await saveSocialAccount(db, { platform: "youtube", externalId: "UC1", accountName: "캐시픽", token: "1//r1", expiresAt: null, key: KEY, now: NOW });
    await saveSocialAccount(db, { platform: "youtube", externalId: "UC2", accountName: "캐시픽 2", token: "1//r2", expiresAt: null, key: KEY, now: NOW });
    const [row] = await db.select().from(schema.socialAccounts);
    expect(row!.tokenEnc).not.toContain("1//r2");
    expect(await getSocialAccount(db, "youtube", KEY)).toMatchObject({ externalId: "UC2", accountName: "캐시픽 2", token: "1//r2" });
    const list = await listSocialAccounts(db);
    expect(list).toEqual([{ platform: "youtube", externalId: "UC2", accountName: "캐시픽 2", expiresAt: null, connectedAt: NOW }]);
    expect(JSON.stringify(list)).not.toContain("1//");
    expect(await getSocialAccount(db, "threads", KEY)).toBeNull();
  });

  it("records an upload and its result", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const { videoId } = await saveVideoScript(db, {
      postId: post!.id,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    });
    const id = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "제목 #Shorts", caption: "설명", now: NOW });
    await updateSocialPost(db, id, { status: "published", externalId: "abc", url: "https://youtube.com/shorts/abc", publishedAt: NOW });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(false);
    const pub = await createSocialPost(db, { videoId, platform: "youtube", visibility: "public", title: "t", caption: "c", now: NOW });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(false);
    await updateSocialPost(db, pub, { status: "published" });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(true);
    await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, pub));
    expect(await listSocialPosts(db, videoId)).toEqual([
      expect.objectContaining({ id, platform: "youtube", visibility: "private", status: "published", url: "https://youtube.com/shorts/abc", error: null }),
    ]);
  });
});
