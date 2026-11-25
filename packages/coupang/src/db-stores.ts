import { apiCache, apiUsage, type schema } from "@repo/db";
import { and, asc, eq, gt, gte, is } from "drizzle-orm";
import { PgDatabase, type PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { CacheStore, UsageEntry, UsageStore } from "./stores";

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;

/** True only for a real Drizzle Postgres database (postgres.js, PGlite, ...), not a look-alike object. */
export function isDrizzlePgDatabase(db: unknown): boolean {
  return is(db, PgDatabase);
}

/** api_usage-backed usage log (works with postgres.js and PGlite). */
export class DbUsageStore implements UsageStore {
  private readonly db: AnyDb;
  readonly hasRealDb: boolean;

  constructor(db: unknown) {
    this.db = db as AnyDb;
    this.hasRealDb = isDrizzlePgDatabase(db);
  }

  async record(entry: UsageEntry): Promise<void> {
    await this.db.insert(apiUsage).values(entry);
  }

  async callTimes(query: { provider: string; endpoint?: string; since: Date }): Promise<Date[]> {
    const rows = await this.db
      .select({ calledAt: apiUsage.calledAt })
      .from(apiUsage)
      .where(
        and(
          eq(apiUsage.provider, query.provider),
          query.endpoint === undefined ? undefined : eq(apiUsage.endpoint, query.endpoint),
          gte(apiUsage.calledAt, query.since),
        ),
      )
      .orderBy(asc(apiUsage.calledAt));
    return rows.map((r) => r.calledAt);
  }
}

/** api_cache-backed response cache. */
export class DbCacheStore implements CacheStore {
  private readonly db: AnyDb;
  readonly hasRealDb: boolean;

  constructor(db: unknown) {
    this.db = db as AnyDb;
    this.hasRealDb = isDrizzlePgDatabase(db);
  }

  async get(key: string, now: Date): Promise<unknown> {
    const [row] = await this.db
      .select({ value: apiCache.value })
      .from(apiCache)
      .where(and(eq(apiCache.key, key), gt(apiCache.expiresAt, now)))
      .limit(1);
    return row?.value;
  }

  async set(key: string, value: unknown, expiresAt: Date): Promise<void> {
    await this.db
      .insert(apiCache)
      .values({ key, value, expiresAt })
      .onConflictDoUpdate({ target: apiCache.key, set: { value, expiresAt } });
  }
}
