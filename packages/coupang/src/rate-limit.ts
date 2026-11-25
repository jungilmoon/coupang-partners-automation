import type { Clock } from "./clock";
import { RateLimitDeferredError } from "./errors";
import type { UsageStore } from "./stores";

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Search endpoint cap per minute (community docs; recheck in the official docs after approval). */
const SEARCH_PER_MINUTE = 50;

interface Window {
  limit: number;
  windowMs: number;
  /** Only count/limit this endpoint; undefined = all endpoints of the provider. */
  endpoint?: string;
}

/**
 * Rolling-window limiter backed by the api_usage log (approved instead of an in-memory token bucket):
 * the limit holds across worker restarts, and no rolling hour ever exceeds hourlyLimit.
 * Over the limit it waits; if the wait would exceed maxWaitMs it throws RateLimitDeferredError.
 */
export class RateLimiter {
  private readonly windows: Window[];

  constructor(
    private readonly opts: {
      provider: string;
      usage: UsageStore;
      clock: Clock;
      hourlyLimit: number;
      maxWaitMs: number;
    },
  ) {
    if (!Number.isInteger(opts.hourlyLimit) || opts.hourlyLimit <= 0) {
      throw new Error(`hourlyLimit must be a positive integer, got ${opts.hourlyLimit}`);
    }
    this.windows = [
      { limit: opts.hourlyLimit, windowMs: HOUR },
      { limit: SEARCH_PER_MINUTE, windowMs: MINUTE, endpoint: "search" },
    ];
  }

  /** Resolves when one more call to `endpoint` is allowed. Record the call right after. */
  async acquire(endpoint: string): Promise<void> {
    for (;;) {
      const now = this.opts.clock.now();
      let allowedAt = now;

      for (const w of this.windows) {
        if (w.endpoint !== undefined && w.endpoint !== endpoint) continue;
        // A call made at t occupies the window while now < t + windowMs.
        const times = await this.opts.usage.callTimes({
          provider: this.opts.provider,
          endpoint: w.endpoint,
          since: new Date(now - w.windowMs + 1),
        });
        if (times.length >= w.limit) {
          const oldestBlocking = times[times.length - w.limit]!.getTime();
          allowedAt = Math.max(allowedAt, oldestBlocking + w.windowMs);
        }
      }

      if (allowedAt <= now) return;
      const wait = allowedAt - now;
      if (wait > this.opts.maxWaitMs) throw new RateLimitDeferredError(new Date(allowedAt));
      await this.opts.clock.sleep(wait);
    }
  }
}
