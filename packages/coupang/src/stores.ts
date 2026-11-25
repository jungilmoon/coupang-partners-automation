export interface UsageEntry {
  provider: string;
  endpoint: string;
  calledAt: Date;
  status: string;
}

/** Log of real API sends (the api_usage table). The rate limiter counts from it. */
export interface UsageStore {
  record(entry: UsageEntry): Promise<void>;
  /** Times of calls at or after `since`, oldest first. */
  callTimes(query: { provider: string; endpoint?: string; since: Date }): Promise<Date[]>;
}

export interface CacheStore {
  /** The value, or undefined when missing or expired at `now`. */
  get(key: string, now: Date): Promise<unknown>;
  set(key: string, value: unknown, expiresAt: Date): Promise<void>;
}
