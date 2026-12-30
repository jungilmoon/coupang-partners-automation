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
  buildInstagramCaption,
  buildInstagramComment,
  buildNaverClipText,
  buildTiktokCaption,
  buildThreadsReply,
  buildThreadsText,
  buildYoutubeComment,
  buildYoutubeText,
  createSocialPost,
  decryptToken,
  deleteManualPost,
  encryptToken,
  getSocialAccount,
  hasPublicSocialPost,
  hasPublishedSocialPost,
  isManualPostUrl,
  listDistribution,
  listSocialAccounts,
  listSocialPosts,
  recordManualPost,
  saveSocialAccount,
  socialTokenKeyFromEnv,
  updateSocialPost,
} from "./social";
import { saveVideoScript } from "./videos";
import * as contentIndex from "./index";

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

describe("YouTube title, description and tags (13-1b)", () => {
  // The real 9TJ script shape (2026-12-19): intro, five products, compare, summary.
  const script = {
    hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요",
    scenes: [
      { kind: "intro" as const, narration: "손이 편한 위생장갑 고를 때 뭘 봐야 할지 헷갈리시죠?", caption: "손이 편한 위생장갑" },
      { kind: "product" as const, productId: 1, narration: "먼저 이지엔 플러스는 대용량을 쟁여 두고 쓰는 분께 잘 맞아요.", caption: "EZn이지엔 플러스" },
      { kind: "product" as const, productId: 2, narration: "이지엔 라이트가 좋아요.", caption: "EZn이지엔 라이트" },
      { kind: "product" as const, productId: 3, narration: "레디홈 케이스형은 빠르게 뽑아 쓰고 싶은 분께 어울려요.", caption: "레디홈 케이스형" },
      { kind: "product" as const, productId: 4, narration: "브릭글로 도톰형을 권해요.", caption: "브릭글로 도톰형" },
      { kind: "product" as const, productId: 5, narration: "마지막으로 코멧 위생장갑을 추천해요.", caption: "코멧 위생장갑" },
      { kind: "compare" as const, narration: "두께와 질감을 먼저 보세요.", caption: "두께와 질감" },
      { kind: "summary" as const, narration: "정리하면 포장 방식부터 보시면 돼요.", caption: "두께·포장 확인" },
    ],
  };
  const t = buildYoutubeText({ script, code: "9TJ", siteHost: "cashpick.kr" });

  it("opens with the disclosure, then where the products are, then the whole script and the product list", () => {
    const lines = t.description.split("\n");
    expect(lines[0]).toBe(DISCLOSURE_TEXT);
    expect(t.description).toContain("프로필 링크 → 코드 9TJ");
    expect(t.description).toContain("https://cashpick.kr/v/9TJ");
    for (const s of script.scenes) expect(t.description).toContain(s.narration);
    for (const name of ["EZn이지엔 플러스", "레디홈 케이스형", "코멧 위생장갑"]) expect(t.description).toContain(`- ${name}`);
    expect(t.description.indexOf(script.scenes[1]!.narration)).toBeLessThan(t.description.indexOf(script.scenes[5]!.narration));
  });

  it("makes 20 tags: 15 Korean (fixed ones, the topic, every product, the criteria) and 5 English", () => {
    expect(t.tags).toHaveLength(20);
    const korean = t.tags.slice(0, 15);
    const english = t.tags.slice(15);
    expect(korean).toEqual(expect.arrayContaining(["쿠팡파트너스", "캐시픽", "구매가이드", "손이 편한 위생장갑", "EZn이지엔 플러스", "레디홈 케이스형", "브릭글로 도톰형", "코멧 위생장갑", "두께와 질감"]));
    expect(english).toHaveLength(5);
    expect(english[0]).toBe("EZn");
    expect(english).toEqual(expect.arrayContaining(["CashPick", "BuyingGuide"]));
    expect(english).not.toContain("Coupang");
    for (const tag of english) expect(tag).toMatch(/^[A-Za-z0-9 ]+$/);
    expect(new Set(t.tags).size).toBe(20);
    // YouTube counts a tag with a space as if quoted; the whole list must stay within 500.
    expect(t.tags.reduce((n, tag) => n + tag.length + (tag.includes(" ") ? 2 : 0), 0) + t.tags.length - 1).toBeLessThanOrEqual(500);
  });

  it("ends the description with the same tags as hashtags, topic and 쿠팡파트너스 first", () => {
    const last = t.description.trim().split("\n").at(-1)!;
    const tags = last.split(" ");
    expect(tags).toHaveLength(20);
    expect(tags.slice(0, 3)).toEqual(["#손이편한위생장갑", "#쿠팡파트너스", "#캐시픽"]);
  });

  it("keeps the title within 100 characters with #Shorts and never shows a price or angle brackets", () => {
    expect(t.title).toBe("손이 편한 위생장갑, 고르기 전에 이것만 보세요 #Shorts");
    const long = buildYoutubeText({ script: { ...script, hook: "가".repeat(120) }, code: "9TJ", siteHost: "cashpick.kr" });
    expect([...long.title].length).toBeLessThanOrEqual(100);
    expect(`${t.title}\n${t.description}`).not.toMatch(/\d[\d,]*\s*원/);
    expect(t.description).not.toMatch(/[<>]/);
  });
});

describe("YouTube link comment (13-1e)", () => {
  it("opens with the disclosure, then the /v address and the profile code, with no price", () => {
    const c = buildYoutubeComment({ code: "9TJ", siteHost: "cashpick.kr" });
    const lines = c.split("\n");
    expect(lines[0]).toBe(DISCLOSURE_TEXT);
    expect(c).toContain("https://cashpick.kr/v/9TJ");
    expect(c).toContain("프로필 링크 → 코드 9TJ");
    expect(c).not.toMatch(/\d[\d,]*\s*원/);
    expect(c.length).toBeLessThan(500);
  });
});

describe("Threads post and link reply (13-2)", () => {
  const script = {
    hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요",
    scenes: [
      { kind: "intro" as const, narration: "헷갈리시죠?", caption: "손이 편한 위생장갑" },
      { kind: "product" as const, productId: 1, narration: "이지엔 플러스가 좋아요.", caption: "EZn이지엔 플러스" },
      { kind: "summary" as const, narration: "포장부터 보세요.", caption: "포장 확인" },
    ],
  };

  it("opens with the disclosure, then the hook, where the link is and the hashtags (topic first), within 500 characters", () => {
    const t = buildThreadsText({ script, code: "9TJ" });
    expect(t.split("\n")[0]).toBe(DISCLOSURE_TEXT);
    expect(t).toContain(script.hook);
    expect(t).toContain("답글");
    // Threads links only the first tag (the topic); the rest show as text, like YouTube's list.
    const tags = t.match(/#\S+/g)!;
    expect(tags[0]).toBe("#손이편한위생장갑");
    expect(tags.slice(1, 4)).toEqual(["#쿠팡파트너스", "#캐시픽", "#구매가이드"]);
    expect(tags).toContain("#EZn이지엔플러스");
    expect(tags.length).toBeGreaterThanOrEqual(5);
    expect(tags.length).toBeLessThanOrEqual(10);
    expect(t.trim().split("\n").at(-1)).toBe(tags.join(" "));
    expect([...t].length).toBeLessThanOrEqual(500);
    expect(t).not.toMatch(/\d[\d,]*\s*원/);
    expect(t).not.toMatch(/https?:/);
    // Stock footage in the video: one credit, inside the limit too.
    const credited = buildThreadsText({ script: { ...script, hook: "가".repeat(600) }, code: "9TJ", stock: true });
    expect(credited.endsWith("\n\nVideos by Coverr (coverr.co)")).toBe(true);
    expect([...credited].length).toBeLessThanOrEqual(500);
    expect(t).not.toContain("Coverr");
    expect(buildYoutubeText({ script, code: "9TJ", siteHost: "cashpick.kr", stock: true }).description).toContain("Videos by Coverr (coverr.co)");
    const long = buildThreadsText({ script: { ...script, hook: "가".repeat(600) }, code: "9TJ" });
    expect([...long].length).toBeLessThanOrEqual(500);
    expect(long.startsWith(DISCLOSURE_TEXT)).toBe(true);
  });

  it("the reply carries the disclosure and the /v address", () => {
    const r = buildThreadsReply({ code: "9TJ", siteHost: "cashpick.kr" });
    expect(r.split("\n")[0]).toBe(DISCLOSURE_TEXT);
    expect(r).toContain("https://cashpick.kr/v/9TJ");
    expect(r.match(/https?:\/\//g)).toHaveLength(1);
  });

  it("Instagram caption (13-3): disclosure first, hook, the profile-link code and up to 15 hashtags, no URL or price", () => {
    const c = buildInstagramCaption({ script, code: "9TJ" });
    expect(c.split("\n")[0]).toBe(DISCLOSURE_TEXT);
    expect(c).toContain(script.hook);
    expect(c).toContain("프로필 링크 → 코드 9TJ");
    const tags = c.match(/#\S+/g)!;
    expect(tags[0]).toBe("#손이편한위생장갑");
    expect(tags.slice(1, 4)).toEqual(["#쿠팡파트너스", "#캐시픽", "#구매가이드"]);
    expect(tags).toContain("#EZn이지엔플러스");
    expect(tags.length).toBeLessThanOrEqual(15);
    expect(new Set(tags).size).toBe(tags.length);
    expect(c.trim().split("\n").at(-1)).toBe(tags.join(" "));
    expect([...c].length).toBeLessThanOrEqual(2200);
    expect(c).not.toMatch(/https?:/);
    expect(c).not.toMatch(/\d[\d,]*\s*원/);
    expect(c).not.toMatch(/[<>]/);
    const long = buildInstagramCaption({ script: { ...script, hook: "가".repeat(3000) }, code: "9TJ" });
    expect([...long].length).toBeLessThanOrEqual(2200);
    expect(long.startsWith(DISCLOSURE_TEXT)).toBe(true);
  });

  it("Instagram comment carries the disclosure, the /v address to copy and the profile-link hint", () => {
    const r = buildInstagramComment({ code: "9TJ", siteHost: "cashpick.kr" });
    expect(r.split("\n")[0]).toBe(DISCLOSURE_TEXT);
    expect(r).toContain("https://cashpick.kr/v/9TJ");
    expect(r).toContain("프로필 링크 → 코드 9TJ");
    expect(r.match(/https?:\/\//g)).toHaveLength(1);
  });
});

describe("upload kit texts for TikTok and Naver Clip (13-4)", () => {
  const script = {
    hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요",
    scenes: [
      { kind: "intro" as const, narration: "헷갈리시죠?", caption: "손이 편한 위생장갑" },
      { kind: "product" as const, productId: 1, narration: "이지엔 플러스가 좋아요.", caption: "EZn이지엔 플러스" },
      { kind: "product" as const, productId: 2, narration: "코멧이 좋아요.", caption: "코멧 위생장갑" },
      { kind: "summary" as const, narration: "포장부터 보세요.", caption: "포장 확인" },
    ],
  };

  it.each([
    ["TikTok", buildTiktokCaption, 2200],
    ["Naver Clip", buildNaverClipText, 1000],
  ] as const)("%s: disclosure first, hook, profile-link code, 5 hashtags topic first, no price or URL", (_name, build, max) => {
    const t = build({ script, code: "9TJ" });
    expect(t.split("\n")[0]).toBe(DISCLOSURE_TEXT);
    expect(t).toContain(script.hook);
    expect(t).toContain("프로필 링크 → 코드 9TJ");
    const tags = t.match(/#\S+/g)!;
    expect(tags).toHaveLength(5);
    expect(tags[0]).toBe("#손이편한위생장갑");
    expect(tags).toContain("#쿠팡파트너스");
    expect(t).not.toMatch(/https?:/);
    expect(t).not.toMatch(/\d[\d,]*\s*원/);
    expect(t).not.toMatch(/[<>]/);
    expect([...t].length).toBeLessThanOrEqual(max);
    const long = build({ script: { ...script, hook: "가".repeat(3000) }, code: "9TJ" });
    expect([...long].length).toBeLessThanOrEqual(max);
    expect(long.startsWith(DISCLOSURE_TEXT)).toBe(true);
  });

  it("accepts only https post links on the platform's own domains", () => {
    expect(isManualPostUrl("tiktok", "https://www.tiktok.com/@cashpick.kr/video/123")).toBe(true);
    expect(isManualPostUrl("tiktok", "https://vm.tiktok.com/ZSabc/")).toBe(true);
    expect(isManualPostUrl("tiktok", "http://www.tiktok.com/@a/video/1")).toBe(false);
    expect(isManualPostUrl("tiktok", "https://tiktok.com.evil.example/x")).toBe(false);
    expect(isManualPostUrl("tiktok", "https://clip.naver.com/x")).toBe(false);
    expect(isManualPostUrl("naver_clip", "https://clip.naver.com/@cashpick/123")).toBe(true);
    expect(isManualPostUrl("naver_clip", "https://naver.me/abc")).toBe(true);
    expect(isManualPostUrl("naver_clip", "https://m.naver.com/x")).toBe(true);
    expect(isManualPostUrl("naver_clip", "https://evilnaver.com/x")).toBe(false);
    expect(isManualPostUrl("naver_clip", "javascript:alert(1)")).toBe(false);
    expect(isManualPostUrl("naver_clip", "not a url")).toBe(false);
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
    const id = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "제목 #Shorts", caption: "설명", tags: ["쿠팡파트너스"], now: NOW });
    await updateSocialPost(db, id, { status: "published", externalId: "abc", url: "https://youtube.com/shorts/abc", publishedAt: NOW });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(false);
    const pub = await createSocialPost(db, { videoId, platform: "youtube", visibility: "public", title: "t", caption: "c", tags: [], now: NOW });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(false);
    await updateSocialPost(db, pub, { status: "published" });
    expect(await hasPublicSocialPost(db, videoId, "youtube")).toBe(true);
    await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, pub));
    expect(await listSocialPosts(db, videoId)).toEqual([
      expect.objectContaining({ id, platform: "youtube", visibility: "private", status: "published", url: "https://youtube.com/shorts/abc", error: null }),
    ]);
  });
  // 2026-12-20: a video already up on a platform (private included) is never uploaded there again.
  it("hasPublishedSocialPost: any post that is up, private included, other than the one given", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const { videoId } = await saveVideoScript(db, {
      postId: post!.id,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    });
    expect(await hasPublishedSocialPost(db, videoId, "youtube")).toBe(false);
    const priv = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "t", caption: "c", tags: [], now: NOW });
    expect(await hasPublishedSocialPost(db, videoId, "youtube")).toBe(false); // queued is not up yet
    await updateSocialPost(db, priv, { status: "published" });
    expect(await hasPublishedSocialPost(db, videoId, "youtube")).toBe(true);
    expect(await hasPublishedSocialPost(db, videoId, "youtube", { exceptId: priv })).toBe(false);
    expect(await hasPublishedSocialPost(db, videoId, "threads")).toBe(false);
    // Deleted or failed posts do not block a new upload.
    const th = await createSocialPost(db, { videoId, platform: "threads", visibility: "public", title: null, caption: "c", tags: [], now: NOW });
    await updateSocialPost(db, th, { status: "deleted" });
    const th2 = await createSocialPost(db, { videoId, platform: "threads", visibility: "public", title: null, caption: "c", tags: [], now: NOW });
    await updateSocialPost(db, th2, { status: "failed", error: "x" });
    expect(await hasPublishedSocialPost(db, videoId, "threads")).toBe(false);
    expect(contentIndex.hasPublishedSocialPost).toBe(hasPublishedSocialPost);
  });

  it("records a TikTok or Naver Clip post made by hand once, marks the video distributed, and lets the record be removed (13-4)", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const { videoId } = await saveVideoScript(db, {
      postId: post!.id,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    });
    await db.update(schema.videos).set({ status: "in_review", videoUrl: "videos/AAA/video.mp4" }).where(eq(schema.videos.id, videoId));
    const id = await recordManualPost(db, { videoId, platform: "tiktok", url: "https://www.tiktok.com/@cashpick.kr/video/1", caption: `${DISCLOSURE_TEXT}\n\n훅`, now: NOW });
    expect((await listSocialPosts(db, videoId))[0]).toMatchObject({ id, platform: "tiktok", visibility: "public", status: "published", url: "https://www.tiktok.com/@cashpick.kr/video/1" });
    expect((await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.status).toBe("distributed");
    await expect(recordManualPost(db, { videoId, platform: "tiktok", url: null, caption: "c", now: NOW })).rejects.toThrow(/이미/);
    // A clip without a link is fine (the operator may not have it yet).
    const clip = await recordManualPost(db, { videoId, platform: "naver_clip", url: null, caption: "c", now: NOW });

    const rows = await listDistribution(db, { limit: 10 });
    const row = rows.find((r) => r.videoId === videoId)!;
    expect(row).toMatchObject({ code: expect.any(String), postTitle: post!.title, status: "distributed" });
    expect(row.platforms.tiktok).toMatchObject({ id, status: "published", url: "https://www.tiktok.com/@cashpick.kr/video/1" });
    expect(row.platforms.naver_clip).toMatchObject({ id: clip, status: "published", url: null });
    expect(row.platforms.youtube).toBeNull();
    expect(Object.keys(row.platforms).sort()).toEqual(["instagram", "naver_clip", "threads", "tiktok", "youtube"]);

    expect(await deleteManualPost(db, id)).toBe(true);
    expect((await listDistribution(db, { limit: 10 })).find((r) => r.videoId === videoId)!.platforms.tiktok).toBeNull();
    // Only hand-made records can be removed here.
    const yt = await createSocialPost(db, { videoId, platform: "youtube", visibility: "public", title: "t", caption: "c", tags: [], now: NOW });
    expect(await deleteManualPost(db, yt)).toBe(false);
  });

  it("lists only rendered videos (in review or distributed) for the distribution page", async () => {
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    const { videoId } = await saveVideoScript(db, {
      postId: post!.id,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    });
    expect((await listDistribution(db, { limit: 10 })).map((r) => r.videoId)).not.toContain(videoId);
    await db.update(schema.videos).set({ status: "in_review", videoUrl: "videos/AAA/video.mp4" }).where(eq(schema.videos.id, videoId));
    expect((await listDistribution(db, { limit: 10 })).map((r) => r.videoId)).toContain(videoId);
  });
});
