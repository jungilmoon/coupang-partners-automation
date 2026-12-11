// Daily caps, api_usage records and api_cache for the YouTube and Gemini clients (step 10).
import { kstDayStart, type ContentDb } from "@repo/content";
import { apiCache, apiUsage } from "@repo/db";
import { and, count, eq, gt, gte } from "drizzle-orm";

export { kstDayStart };

export class DailyLimitError extends Error {
  constructor(
    readonly provider: string,
    readonly limit: number,
  ) {
    super(`${provider} daily limit reached (${limit} per KST day); try again tomorrow`);
    this.name = "DailyLimitError";
  }
}

/**
 * Checks today's count, then records the call BEFORE it is sent (fail safe: a call that could not
 * be recorded is never sent).
 */
export async function reserveDailyCall(
  db: ContentDb,
  { provider, endpoint, limit, now }: { provider: string; endpoint: string; limit: number; now: Date },
): Promise<void> {
  const [row] = await db
    .select({ n: count() })
    .from(apiUsage)
    .where(and(eq(apiUsage.provider, provider), eq(apiUsage.endpoint, endpoint), gte(apiUsage.calledAt, kstDayStart(now))));
  if ((row?.n ?? 0) >= limit) throw new DailyLimitError(provider, limit);
  await db.insert(apiUsage).values({ provider, endpoint, status: "sent", calledAt: now });
}

/** Records a call that has no daily cap of its own (e.g. videos.list, 1 quota unit). */
export async function recordCall(db: ContentDb, { provider, endpoint, now }: { provider: string; endpoint: string; now: Date }) {
  await db.insert(apiUsage).values({ provider, endpoint, status: "sent", calledAt: now });
}

export async function readCache<T>(db: ContentDb, key: string, now: Date): Promise<T | undefined> {
  const [row] = await db
    .select({ value: apiCache.value })
    .from(apiCache)
    .where(and(eq(apiCache.key, key), gt(apiCache.expiresAt, now)));
  return row?.value as T | undefined;
}

export async function writeCache(db: ContentDb, key: string, value: unknown, expiresAt: Date): Promise<void> {
  await db
    .insert(apiCache)
    .values({ key, value, expiresAt })
    .onConflictDoUpdate({ target: apiCache.key, set: { value, expiresAt } });
}
