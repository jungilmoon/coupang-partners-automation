// Step 14: platform numbers for our public posts, once a day (05:00 KST). YouTube reads up to 50
// videos a call; Threads and Instagram one post a call (insights). Every call is recorded in
// api_usage first and capped per platform and KST day. A missing insights permission stops only
// that platform ("권한 필요"); the operator gets one summary note when something went wrong.
import { getSocialAccount, listStatTargets, rescoreTopics, saveSocialStats, type StatsApiPlatform } from "@repo/content";
import { StatsPermissionError, reserveDailyCall, type InstagramClient, type ThreadsClient, type YoutubeUploader } from "@repo/video";
import { sanitizeError } from "../sanitize";
import type { JobDeps, JobDetail } from "./types";

/** Calls per platform and KST day (YouTube: 50 videos a call). */
export const STATS_DAILY_CALLS = 100;

export interface StatsClients {
  key: Buffer;
  youtube: (refreshToken: string) => YoutubeUploader;
  threads: (token: string, userId: string) => ThreadsClient;
  instagram: (token: string, userId: string) => InstagramClient;
}

const PROVIDER: Record<StatsApiPlatform, string> = { youtube: "youtube-upload", threads: "threads", instagram: "instagram" };
const NAME: Record<StatsApiPlatform, string> = { youtube: "유튜브", threads: "스레드", instagram: "인스타그램" };

export async function runSocialStats(deps: JobDeps): Promise<JobDetail> {
  const { db } = deps;
  const detail: JobDetail = { saved: 0, failed: 0, permission: 0, noChannel: 0 };
  if (!deps.social) return { ...detail, notConfigured: 1 };
  const clients = deps.social();
  const targets = await listStatTargets(db, { now: deps.now() });
  const notes: string[] = [];

  for (const platform of ["youtube", "threads", "instagram"] as const) {
    const posts = targets.filter((t) => t.platform === platform);
    if (posts.length === 0) continue;
    const account = await getSocialAccount(db, platform, clients.key);
    if (!account) {
      detail.noChannel! += posts.length;
      continue;
    }
    const reserve = () => reserveDailyCall(db, { provider: PROVIDER[platform], endpoint: "stats", limit: STATS_DAILY_CALLS, now: deps.now() });
    try {
      if (platform === "youtube") {
        const yt = clients.youtube(account.token);
        for (let i = 0; i < posts.length; i += 50) {
          const chunk = posts.slice(i, i + 50);
          await reserve();
          const stats = await yt.statistics(chunk.map((p) => p.externalId));
          for (const p of chunk) {
            const s = stats.get(p.externalId);
            if (!s) {
              detail.failed! += 1;
              continue;
            }
            await saveSocialStats(db, { socialPostId: p.id, stats: s, now: deps.now() });
            detail.saved! += 1;
          }
        }
      } else {
        const client = platform === "threads" ? clients.threads(account.token, account.externalId) : clients.instagram(account.token, account.externalId);
        for (const p of posts) {
          await reserve();
          try {
            await saveSocialStats(db, { socialPostId: p.id, stats: await client.insights(p.externalId), now: deps.now() });
            detail.saved! += 1;
          } catch (e) {
            if (e instanceof StatsPermissionError) throw e;
            detail.failed! += 1;
            console.warn(`[worker] social-stats ${platform} #${p.id}: ${sanitizeError(e)}`);
          }
        }
      }
    } catch (e) {
      if (e instanceof StatsPermissionError) {
        detail.permission! += 1;
        notes.push(e.message);
      } else if (e instanceof Error && e.name === "DailyLimitError") {
        notes.push(`${NAME[platform]} 조회수: 오늘 호출 한도(${STATS_DAILY_CALLS}회)를 다 썼습니다.`);
      } else {
        detail.failed! += 1;
        notes.push(`${NAME[platform]} 조회수를 가져오지 못했습니다: ${sanitizeError(e)}`);
      }
    }
  }
  if (notes.length > 0) await deps.notify?.("플랫폼 조회수 수집 확인 필요", notes.join("\n")).catch(() => undefined);
  return detail;
}

/** Step 14: the weekly loop — pending topic scores get the site and video performance of 14 days. */
export async function runPerformanceWeekly(deps: JobDeps): Promise<JobDetail> {
  const { updated } = await rescoreTopics(deps.db, { now: deps.now() });
  return { updated };
}
