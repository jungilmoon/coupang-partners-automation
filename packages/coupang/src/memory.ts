// In-memory stores for tests and scripts. Production uses db-stores.ts.
import type { CacheStore, UsageEntry, UsageStore } from "./stores";

export class MemoryUsageStore implements UsageStore {
  readonly entries: UsageEntry[] = [];

  async record(entry: UsageEntry): Promise<void> {
    this.entries.push(entry);
  }

  async callTimes(query: { provider: string; endpoint?: string; since: Date }): Promise<Date[]> {
    return this.entries
      .filter(
        (e) =>
          e.provider === query.provider &&
          (query.endpoint === undefined || e.endpoint === query.endpoint) &&
          e.calledAt.getTime() >= query.since.getTime(),
      )
      .map((e) => e.calledAt)
      .sort((a, b) => a.getTime() - b.getTime());
  }
}

export class MemoryCacheStore implements CacheStore {
  private readonly map = new Map<string, { value: unknown; expiresAt: Date }>();

  async get(key: string, now: Date): Promise<unknown> {
    const entry = this.map.get(key);
    if (!entry || entry.expiresAt.getTime() <= now.getTime()) return undefined;
    return entry.value;
  }

  async set(key: string, value: unknown, expiresAt: Date): Promise<void> {
    this.map.set(key, { value, expiresAt });
  }
}
