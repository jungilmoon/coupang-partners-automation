import { CoupangClient } from "./client";
import { systemClock, type Clock } from "./clock";
import { DbCacheStore, DbUsageStore } from "./db-stores";
import type { CacheStore, UsageStore } from "./stores";
import { httpTransport, mockTransport } from "./transport";

const HOUR = 3_600_000;
const DEFAULT_HOURLY_LIMIT = 20;
/** Account-wide limit per the plan (community docs: ~30/hour, 24 h ban when exceeded). */
const MAX_HOURLY_LIMIT = 30;

type Env = Record<string, string | undefined>;

function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${value}"`);
  return n;
}

/**
 * Builds the client from environment variables. Internal: the package exports only
 * createCoupangClientWithDb; this one exists so tests can inject in-memory stores in mock mode.
 * COUPANG_MOCK defaults to mock: only the exact value "false" enables real calls.
 * Real mode requires the DB stores and the system clock, so the limit and usage log cannot be bypassed.
 */
export function createCoupangClient(opts: {
  env?: Env;
  usage: UsageStore;
  cache: CacheStore;
  clock?: Clock;
  /** Admin setting (settings.coupang_hourly_limit). Can only lower the env limit. */
  hourlyLimit?: number;
}): CoupangClient {
  const env = opts.env ?? process.env;
  const isMock = env.COUPANG_MOCK !== "false";
  const envLimit = positiveInt(env.COUPANG_HOURLY_LIMIT, DEFAULT_HOURLY_LIMIT, "COUPANG_HOURLY_LIMIT");
  if (envLimit > MAX_HOURLY_LIMIT) {
    throw new Error(`COUPANG_HOURLY_LIMIT must be at most ${MAX_HOURLY_LIMIT}, got ${envLimit}`);
  }
  if (opts.hourlyLimit !== undefined && (!Number.isInteger(opts.hourlyLimit) || opts.hourlyLimit <= 0)) {
    throw new Error(`hourlyLimit must be a positive integer, got ${opts.hourlyLimit}`);
  }
  const hourlyLimit = Math.min(envLimit, opts.hourlyLimit ?? envLimit, MAX_HOURLY_LIMIT);
  const maxWaitMs = positiveInt(env.COUPANG_MAX_WAIT_MS, HOUR, "COUPANG_MAX_WAIT_MS");

  if (isMock) {
    return new CoupangClient({
      transport: mockTransport(),
      usage: opts.usage,
      cache: opts.cache,
      clock: opts.clock ?? systemClock,
      subId: env.COUPANG_SUB_ID || "mock",
      hourlyLimit,
      maxWaitMs,
      isMock: true,
    });
  }

  const accessKey = env.COUPANG_ACCESS_KEY;
  const secretKey = env.COUPANG_SECRET_KEY;
  const subId = env.COUPANG_SUB_ID;
  if (!accessKey || !secretKey) {
    throw new Error("COUPANG_ACCESS_KEY and COUPANG_SECRET_KEY are required when COUPANG_MOCK=false");
  }
  if (!subId) {
    throw new Error("COUPANG_SUB_ID is required when COUPANG_MOCK=false (links without a Sub ID may be excluded from settlement)");
  }

  if (opts.clock) {
    throw new Error("A custom clock is not allowed when COUPANG_MOCK=false (it could skip rate-limit waits)");
  }
  if (!(opts.usage instanceof DbUsageStore) || !(opts.cache instanceof DbCacheStore)) {
    throw new Error(
      "Real mode requires DbUsageStore and DbCacheStore (api_usage/api_cache) so the limit is shared and every call is logged",
    );
  }
  if (!opts.usage.hasRealDb || !opts.cache.hasRealDb) {
    throw new Error("Real mode requires a Drizzle Postgres database (createDb from @repo/db), not a look-alike object");
  }

  return new CoupangClient({
    transport: httpTransport({ accessKey, secretKey, clock: systemClock }),
    usage: opts.usage,
    cache: opts.cache,
    clock: systemClock,
    subId,
    hourlyLimit,
    maxWaitMs,
    isMock: false,
  });
}

/**
 * The public way to get a client: api_usage and api_cache tables in Postgres.
 * `clock` is honored only in mock mode.
 */
export function createCoupangClientWithDb(
  db: unknown,
  opts: { env?: Env; clock?: Clock; hourlyLimit?: number } = {},
): CoupangClient {
  return createCoupangClient({ ...opts, usage: new DbUsageStore(db), cache: new DbCacheStore(db) });
}
