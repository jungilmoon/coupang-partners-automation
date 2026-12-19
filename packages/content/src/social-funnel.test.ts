// Step 14: platform stats, /v visits, the short-form funnel per video and category, and the video
// part of the topic score (PGlite + seed).
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import { funnelByCategory, rescoreTopics, videoFunnel, videoPerformanceByCategory } from "./reports";
import { ManualStatsError, latestStatsByPost, listStatTargets, recordManualStats, recordVideoVisit, saveSocialStats } from "./social-stats";
import { createSocialPost, updateSocialPost } from "./social";
import { saveVideoScript } from "./videos";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));
/** 2026-11-27 12:00 KST. */
const NOW = new Date("2026-11-27T03:00:00Z");
const RANGE = { from: "2026-11-14", to: "2026-11-27" };
const kst = (date: string, time = "12:00") => new Date(`${date}T${time}:00+09:00`);

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  await seed(db, { now: NOW });
  await db.delete(schema.clicks);
  await db.delete(schema.reportOrders);
  await db.delete(schema.reportDaily);
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const script = { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) };

describe("short-form funnel (step 14)", () => {
  let db: TestDb;
  let videoId: number;
  let code: string;
  let postId: number;
  let categoryId: number;
  let linkId: number;
  let coupangProductId: string;

  beforeEach(async () => {
    db = await createTestDb();
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, "air-fryer-guide"));
    postId = post!.id;
    categoryId = post!.categoryId!;
    ({ videoId, code } = await saveVideoScript(db, { postId, script, model: "guide-assembly", now: NOW, random: () => 0 }));
    await db.update(schema.videos).set({ status: "distributed", videoUrl: "videos/x/video.mp4" }).where(eq(schema.videos.id, videoId));
    const [pp] = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, postId));
    const [product] = await db.select().from(schema.products).where(eq(schema.products.id, pp!.productId));
    coupangProductId = product!.coupangProductId;
    const [link] = await db.select().from(schema.links).where(eq(schema.links.productId, product!.id));
    linkId = link!.id;
  });

  const publish = async (platform: "youtube" | "threads" | "instagram" | "tiktok" | "naver_clip", externalId: string | null, at = kst("2026-11-20")) => {
    const id = await createSocialPost(db, { videoId, platform, visibility: "public", title: null, caption: "c", tags: [], now: at });
    await updateSocialPost(db, id, { status: "published", ...(externalId ? { externalId } : {}), publishedAt: at });
    return id;
  };

  it("lists public published API posts of the last 60 days as stat targets", async () => {
    const yt = await publish("youtube", "YT1");
    await publish("threads", "TH1");
    await publish("tiktok", null);
    const old = await publish("instagram", "IG-OLD", kst("2026-09-01"));
    const priv = await createSocialPost(db, { videoId, platform: "youtube", visibility: "private", title: "t", caption: "c", tags: [], now: NOW });
    await updateSocialPost(db, priv, { status: "published", externalId: "YTP" });
    const targets = await listStatTargets(db, { now: NOW });
    expect(targets.map((t) => t.externalId).sort()).toEqual(["TH1", "YT1"]);
    expect(targets.find((t) => t.id === yt)?.platform).toBe("youtube");
    expect(targets.some((t) => t.id === old)).toBe(false);
  });

  it("keeps one snapshot per post and KST day (a second run the same day replaces it)", async () => {
    const yt = await publish("youtube", "YT1");
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 100, likes: 2, comments: 0, shares: null }, now: kst("2026-11-26") });
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 150, likes: 3, comments: 1, shares: null }, now: kst("2026-11-27", "09:00") });
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 180, likes: 3, comments: 1, shares: null }, now: kst("2026-11-27", "23:00") });
    expect(await db.select().from(schema.socialPostStats)).toHaveLength(2);
    expect((await latestStatsByPost(db, [yt])).get(yt)).toMatchObject({ date: "2026-11-27", views: 180 });
  });

  it("takes typed-in views for TikTok and Naver Clip only", async () => {
    const tt = await publish("tiktok", null);
    await recordManualStats(db, { socialPostId: tt, views: 420, now: NOW });
    expect((await latestStatsByPost(db, [tt])).get(tt)?.views).toBe(420);
    const yt = await publish("youtube", "YT1");
    await expect(recordManualStats(db, { socialPostId: yt, views: 1, now: NOW })).rejects.toBeInstanceOf(ManualStatsError);
    await expect(recordManualStats(db, { socialPostId: tt, views: -1, now: NOW })).rejects.toBeInstanceOf(ManualStatsError);
  });

  it("counts /v visits per video and KST day, ignoring unknown codes and unpublished guides", async () => {
    expect(await recordVideoVisit(db, { code: code.toLowerCase(), now: kst("2026-11-26") })).toBe(true);
    await recordVideoVisit(db, { code, now: kst("2026-11-26", "23:59") });
    await recordVideoVisit(db, { code, now: kst("2026-11-27", "00:01") });
    expect(await recordVideoVisit(db, { code: "ZZZ", now: NOW })).toBe(false);
    expect(await recordVideoVisit(db, { code: "<script>", now: NOW })).toBe(false);
    const rows = await db.select().from(schema.videoVisits).orderBy(schema.videoVisits.date);
    expect(rows.map((r) => [r.date, r.count])).toEqual([
      ["2026-11-26", 2],
      ["2026-11-27", 1],
    ]);
    await db.update(schema.posts).set({ status: "unpublished" }).where(eq(schema.posts.id, postId));
    expect(await recordVideoVisit(db, { code, now: NOW })).toBe(false);
  });

  it("builds the funnel: views per platform → visits → /v clicks → orders by click share", async () => {
    const yt = await publish("youtube", "YT1");
    const th = await publish("threads", "TH1");
    const tt = await publish("tiktok", null);
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 1000, likes: 10, comments: 1, shares: null }, now: kst("2026-11-25") });
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 1200, likes: 12, comments: 1, shares: null }, now: kst("2026-11-26") });
    await saveSocialStats(db, { socialPostId: th, stats: { views: 300, likes: 1, comments: 0, shares: 0 }, now: kst("2026-11-26") });
    await recordManualStats(db, { socialPostId: tt, views: 500, now: kst("2026-11-26") });
    for (let i = 0; i < 40; i++) await recordVideoVisit(db, { code, now: kst("2026-11-26") });
    // 4 clicks from /v (one with a trailing slash, lower case), 4 from the guide: the video earns half.
    const v = (ref: string) => ({ linkId, postId, referrer: ref, clickedAt: kst("2026-11-26") });
    await db.insert(schema.clicks).values([
      v(`https://cashpick.kr/v/${code}`),
      v(`https://cashpick.kr/v/${code}`),
      v(`https://cashpick.kr/v/${code}`),
      v(`https://cashpick.kr/v/${code.toLowerCase()}/`),
      ...Array.from({ length: 4 }, () => v("https://cashpick.kr/guide/air-fryer-guide")),
    ]);
    await db.insert(schema.reportOrders).values({ date: "2026-11-26", coupangProductId, productName: "p", quantity: 2, gmv: 100000, commission: 3000, subId: "s" } as typeof schema.reportOrders.$inferInsert);

    const [row] = await videoFunnel(db, RANGE);
    expect(row).toMatchObject({
      code,
      views: { youtube: 1200, threads: 300, instagram: null, tiktok: 500, naver_clip: null },
      totalViews: 2000,
      visits: 40,
      clicks: 4,
      orders: 1,
      commission: 1500,
    });
    expect(funnelByCategory([row!])[0]).toMatchObject({ categoryId, videos: 1, totalViews: 2000, visits: 40, clicks: 4, commission: 1500 });
    // A snapshot after the range end is not used.
    expect((await videoFunnel(db, { from: "2026-11-14", to: "2026-11-25" }))[0]!.views.youtube).toBe(1000);
  });

  it("scores the video part per category and puts it in the topic reason", async () => {
    const yt = await publish("youtube", "YT1");
    await saveSocialStats(db, { socialPostId: yt, stats: { views: 100, likes: null, comments: null, shares: null }, now: kst("2026-11-26") });
    for (let i = 0; i < 10; i++) await recordVideoVisit(db, { code, now: kst("2026-11-26") });
    const perf = await videoPerformanceByCategory(db, { now: NOW });
    expect(perf.find((p) => p.categoryId === categoryId)?.index).toBe(1);

    const [topic] = await db
      .insert(schema.topics)
      .values({ title: "테스트 영상 성과", keyword: "테스트 영상 성과", categoryId, source: "manual", status: "pending", baseScore: 0.5, score: 0.5 } as typeof schema.topics.$inferInsert)
      .returning();
    await rescoreTopics(db, { now: NOW });
    const [after] = await db.select().from(schema.topics).where(eq(schema.topics.id, topic!.id));
    expect(after!.score).toBeCloseTo(0.7, 4);
    expect(after!.scoreReason).toBe("카테고리 성과 — 영상 +0.20 (1위)");
  });
});
