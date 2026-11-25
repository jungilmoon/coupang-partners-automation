import { describe, expect, it } from "vitest";
import { FakeClock } from "./clock";
import { RateLimitDeferredError } from "./errors";
import { MemoryUsageStore } from "./memory";
import { RateLimiter } from "./rate-limit";

const HOUR = 3_600_000;
const MINUTE = 60_000;

function setup(opts: { hourlyLimit: number; maxWaitMs?: number }) {
  const clock = new FakeClock(Date.parse("2026-11-26T00:00:00Z"));
  const usage = new MemoryUsageStore();
  const limiter = new RateLimiter({
    provider: "coupang",
    usage,
    clock,
    hourlyLimit: opts.hourlyLimit,
    maxWaitMs: opts.maxWaitMs ?? HOUR,
  });
  const call = async (endpoint: string) => {
    await limiter.acquire(endpoint);
    await usage.record({ provider: "coupang", endpoint, calledAt: new Date(clock.now()), status: "200" });
  };
  return { clock, usage, limiter, call };
}

describe("RateLimiter (rolling 1-hour window over api_usage)", () => {
  it("lets calls through immediately while under the hourly limit", async () => {
    const { clock, call } = setup({ hourlyLimit: 3 });
    await call("search");
    await call("goldbox");
    await call("deeplink");
    expect(clock.sleeps).toEqual([]);
  });

  it("waits instead of failing when the hourly limit is reached", async () => {
    const { clock, call } = setup({ hourlyLimit: 2 });
    const start = clock.now();
    await call("search");
    clock.advance(10 * MINUTE);
    await call("search");
    clock.advance(5 * MINUTE);

    await call("search"); // 3rd call in the same hour

    // Must wait until the first call (at start) leaves the window: start + 1h.
    expect(clock.sleeps).toHaveLength(1);
    expect(clock.now()).toBe(start + HOUR);
  });

  it("never allows more than the limit in any rolling hour", async () => {
    const { clock, call, usage } = setup({ hourlyLimit: 5 });
    for (let i = 0; i < 23; i++) {
      await call(i % 2 ? "search" : "bestcategories");
      clock.advance(MINUTE);
    }
    const times = usage.entries.map((e) => e.calledAt.getTime());
    for (const t of times) {
      const inWindow = times.filter((x) => x >= t && x < t + HOUR).length;
      expect(inWindow).toBeLessThanOrEqual(5);
    }
  });

  it("only counts calls of its own provider", async () => {
    const { clock, usage, call } = setup({ hourlyLimit: 1 });
    await usage.record({ provider: "anthropic", endpoint: "messages", calledAt: new Date(clock.now()), status: "200" });
    await call("search");
    expect(clock.sleeps).toEqual([]);
  });

  it("applies the 50-per-minute search limit on top of the hourly limit", async () => {
    const { clock, call } = setup({ hourlyLimit: 1000 });
    const start = clock.now();
    for (let i = 0; i < 50; i++) await call("search");
    expect(clock.sleeps).toEqual([]);
    await call("search");
    expect(clock.now()).toBe(start + MINUTE);
  });

  it("throws RateLimitDeferredError when the wait would exceed maxWaitMs", async () => {
    const { clock, call } = setup({ hourlyLimit: 1, maxWaitMs: 10 * MINUTE });
    const start = clock.now();
    await call("search");
    const err = await call("search").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitDeferredError);
    expect((err as RateLimitDeferredError).retryAt.getTime()).toBe(start + HOUR);
    expect(clock.sleeps).toEqual([]);
  });

  it("rejects a non-positive hourly limit", () => {
    const clock = new FakeClock(0);
    expect(
      () => new RateLimiter({ provider: "coupang", usage: new MemoryUsageStore(), clock, hourlyLimit: 0, maxWaitMs: HOUR }),
    ).toThrow();
  });
});
