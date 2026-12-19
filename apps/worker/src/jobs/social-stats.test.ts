// Step 14: social-stats (daily platform numbers) and performance-weekly (topic rescore) jobs.
import { createSocialPost, saveSocialAccount, saveVideoScript, updateSocialPost } from "@repo/content";
import { schema } from "@repo/db";
import { StatsPermissionError, type InstagramClient, type ThreadsClient, type YoutubeUploader } from "@repo/video";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, apiUsageCount, createSeededDb, makeDeps, postBySlug, type TestDb } from "../test-helpers";
import { STATS_DAILY_CALLS, runPerformanceWeekly, runSocialStats, type StatsClients } from "./social-stats";

const KEY = randomBytes(32);
const stats = (views: number) => ({ views, likes: 1, comments: 0, shares: null });

describe("social-stats", () => {
  let db: TestDb;
  let videoId: number;

  beforeEach(async () => {
    db = await createSeededDb();
    const postId = (await postBySlug(db, "air-fryer-guide")).id;
    ({ videoId } = await saveVideoScript(db, {
      postId,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "guide-assembly",
      now: NOW,
    }));
    for (const platform of ["youtube", "threads", "instagram"] as const) {
      await saveSocialAccount(db, { platform, externalId: `${platform}-user`, accountName: "캐시픽", token: `${platform}-token`, expiresAt: null, key: KEY, now: NOW });
    }
  });

  const publish = async (platform: "youtube" | "threads" | "instagram", externalId: string) => {
    const id = await createSocialPost(db, { videoId, platform, visibility: "public", title: null, caption: "c", tags: [], now: NOW });
    await updateSocialPost(db, id, { status: "published", externalId, publishedAt: NOW });
    return id;
  };

  function clients(over: { threadsInsights?: ThreadsClient["insights"]; instagramInsights?: InstagramClient["insights"] } = {}) {
    const seen = { youtubeIds: [] as string[][], threadsUser: "", instagramUser: "" };
    const c: StatsClients = {
      key: KEY,
      youtube: () =>
        ({
          statistics: async (ids: string[]) => {
            seen.youtubeIds.push(ids);
            return new Map(ids.map((id) => [id, stats(1000)]));
          },
        }) as unknown as YoutubeUploader,
      threads: (_t, userId) => {
        seen.threadsUser = userId;
        return { insights: over.threadsInsights ?? (async () => stats(200)) } as unknown as ThreadsClient;
      },
      instagram: (_t, userId) => {
        seen.instagramUser = userId;
        return { insights: over.instagramInsights ?? (async () => stats(50)) } as unknown as InstagramClient;
      },
    };
    return { c, seen };
  }

  const views = async () =>
    new Map((await db.select().from(schema.socialPostStats)).map((r) => [r.socialPostId, r.views]));

  it("saves today's numbers for every public post, recording each call first", async () => {
    const yt = await publish("youtube", "YT1");
    const th = await publish("threads", "TH1");
    const ig = await publish("instagram", "IG1");
    const { c, seen } = clients();
    const detail = await runSocialStats({ ...makeDeps(db), social: () => c });
    expect(detail).toMatchObject({ saved: 3, failed: 0, permission: 0, noChannel: 0 });
    expect(await views()).toEqual(new Map([[yt, 1000], [th, 200], [ig, 50]]));
    expect(seen).toMatchObject({ youtubeIds: [["YT1"]], threadsUser: "threads-user", instagramUser: "instagram-user" });
    expect(await apiUsageCount(db, { endpoint: "stats" })).toBe(3);
  });

  it("a missing insights permission stops only that platform and sends one note", async () => {
    await publish("youtube", "YT1");
    await publish("threads", "TH1");
    const ig = await publish("instagram", "IG1");
    const notify = vi.fn(async () => {});
    const { c } = clients({
      threadsInsights: async () => {
        throw new StatsPermissionError("threads", "스레드 조회수 권한(threads_manage_insights)이 없습니다.");
      },
    });
    const detail = await runSocialStats({ ...makeDeps(db), social: () => c, notify });
    expect(detail).toMatchObject({ saved: 2, permission: 1 });
    expect((await views()).get(ig)).toBe(50);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(String((notify.mock.calls[0] as unknown[])[1])).toContain("threads_manage_insights");
  });

  it("skips a platform with no connected channel, and is a no-op without social clients", async () => {
    await publish("threads", "TH1");
    await db.delete(schema.socialAccounts).where(eq(schema.socialAccounts.platform, "threads"));
    const { c } = clients();
    expect(await runSocialStats({ ...makeDeps(db), social: () => c })).toMatchObject({ saved: 0, noChannel: 1 });
    expect(await runSocialStats(makeDeps(db))).toMatchObject({ notConfigured: 1 });
  });

  it("stops at the daily cap", async () => {
    await publish("threads", "TH1");
    await db.insert(schema.apiUsage).values(Array.from({ length: STATS_DAILY_CALLS }, () => ({ provider: "threads", endpoint: "stats", calledAt: NOW, status: "sent" })));
    const { c } = clients();
    const notify = vi.fn(async () => {});
    expect(await runSocialStats({ ...makeDeps(db), social: () => c, notify })).toMatchObject({ saved: 0 });
    expect(String((notify.mock.calls[0] as unknown[])[1])).toContain("한도");
  });

  it("performance-weekly rescores the pending topics", async () => {
    const pending = (await db.select().from(schema.topics).where(eq(schema.topics.status, "pending"))).length;
    expect(await runPerformanceWeekly(makeDeps(db))).toEqual({ updated: pending });
  });
});
