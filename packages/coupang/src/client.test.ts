import { describe, expect, it, vi } from "vitest";
import { CoupangClient } from "./client";
import { FakeClock } from "./clock";
import { CoupangApiError } from "./errors";
import { MemoryCacheStore, MemoryUsageStore } from "./memory";
import { mockTransport } from "./transport";
import type { Transport } from "./transport";

const HOUR = 3_600_000;

function setup(opts: { hourlyLimit?: number; transport?: Transport } = {}) {
  const clock = new FakeClock(Date.parse("2026-11-26T00:00:00Z"));
  const usage = new MemoryUsageStore();
  const cache = new MemoryCacheStore();
  const inner = opts.transport ?? mockTransport();
  const transport = vi.fn(inner);
  const client = new CoupangClient({
    transport,
    usage,
    cache,
    clock,
    subId: "test-sub",
    hourlyLimit: opts.hourlyLimit ?? 20,
    maxWaitMs: 2 * HOUR,
    isMock: false,
  });
  return { clock, usage, cache, transport, client };
}

describe("CoupangClient", () => {
  it("search returns validated products and sends keyword, limit and subId", async () => {
    const { client, transport } = setup();
    const result = await client.search("텐트", { limit: 5 });
    expect(result.productData.length).toBeGreaterThan(0);
    expect(result.productData[0]).toMatchObject({ productName: expect.any(String), productPrice: expect.any(Number) });
    const req = transport.mock.calls[0]![0];
    expect(req.method).toBe("GET");
    expect(req.path).toBe("/v2/providers/affiliate_open_api/apis/openapi/v1/products/search");
    expect(Object.fromEntries(req.query)).toEqual({ keyword: "텐트", limit: "5", subId: "test-sub" });
  });

  it("caches search results for 24 hours", async () => {
    const { client, transport, clock } = setup();
    await client.search("텐트");
    clock.advance(23 * HOUR);
    await client.search("텐트");
    expect(transport).toHaveBeenCalledTimes(1);

    clock.advance(2 * HOUR);
    await client.search("텐트");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("treats different search params as different cache entries", async () => {
    const { client, transport } = setup();
    await client.search("텐트");
    await client.search("텐트", { limit: 3 });
    await client.search("의자");
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("treats different best categories as different cache entries (the id is in the path)", async () => {
    const { client, transport } = setup();
    await client.bestCategories(1016, { limit: 5 });
    await client.bestCategories(1013, { limit: 5 });
    await client.bestCategories(1016, { limit: 5 });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls.map((c) => c[0].path)).toEqual([
      "/v2/providers/affiliate_open_api/apis/openapi/v1/products/bestcategories/1016",
      "/v2/providers/affiliate_open_api/apis/openapi/v1/products/bestcategories/1013",
    ]);
  });

  it("never caches reports", async () => {
    const { client, transport } = setup();
    await client.reports("clicks", { startDate: "20261101", endDate: "20261125" });
    await client.reports("clicks", { startDate: "20261101", endDate: "20261125" });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("does not send when the usage record cannot be written (fail safe: every send is counted)", async () => {
    const { client, transport, usage } = setup();
    usage.record = async () => {
      throw new Error("db down");
    };
    await expect(client.goldbox()).rejects.toThrow("db down");
    expect(transport).not.toHaveBeenCalled();
  });

  it("records api_usage for every real send but not for cache hits", async () => {
    const { client, usage } = setup();
    await client.search("텐트");
    await client.search("텐트");
    await client.goldbox();
    expect(usage.entries.map((e) => e.endpoint)).toEqual(["search", "goldbox"]);
    expect(usage.entries.every((e) => e.provider === "coupang")).toBe(true);
  });

  it("waits instead of failing when the hourly limit is reached", async () => {
    const { client, clock, transport } = setup({ hourlyLimit: 2 });
    const start = clock.now();
    await client.search("a");
    await client.search("b");
    await client.search("c");
    expect(transport).toHaveBeenCalledTimes(3);
    expect(clock.now()).toBe(start + HOUR);
  });

  it("serializes concurrent calls so the limit holds", async () => {
    const { client, usage, clock } = setup({ hourlyLimit: 2 });
    const start = clock.now();
    await Promise.all([client.search("a"), client.search("b"), client.search("c")]);
    const times = usage.entries.map((e) => e.calledAt.getTime()).sort((x, y) => x - y);
    expect(times).toEqual([start, start, start + HOUR]);
  });

  it("throws CoupangApiError when rCode is not 0 and records the failure", async () => {
    const { client, usage } = setup();
    const err = await client.search("__error__").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoupangApiError);
    expect((err as CoupangApiError).rCode).not.toBe("0");
    expect(usage.entries).toHaveLength(1);
  });

  it("does not cache failed responses", async () => {
    const { client, transport } = setup();
    await client.search("__error__").catch(() => undefined);
    await client.search("__error__").catch(() => undefined);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("throws CoupangApiError on an HTTP error status", async () => {
    const { client } = setup({
      transport: async () => ({ status: 500, json: { rCode: "500", rMessage: "server error", data: null } }),
    });
    await expect(client.goldbox()).rejects.toBeInstanceOf(CoupangApiError);
  });

  it("refuses a search keyword over 50 characters without sending it", async () => {
    const { client, transport } = setup();
    await expect(client.search("가".repeat(51))).rejects.toThrow(/50/);
    expect(transport).not.toHaveBeenCalled();
    await expect(client.search("가".repeat(50))).resolves.toBeTruthy();
  });

  it("refuses a deeplink request over 20 URLs without sending it", async () => {
    const { client, transport } = setup();
    const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://www.coupang.com/vp/products/${i}`);
    await expect(client.deeplink(urls(21))).rejects.toThrow(/20/);
    expect(transport).not.toHaveBeenCalled();
    await expect(client.deeplink(urls(20))).resolves.toBeTruthy();
  });

  it("reads rCode and rMessage of an error body that has no data field", async () => {
    const { client } = setup({
      transport: async () => ({ status: 200, json: { rCode: "400", rMessage: "keyword maximum length is 50" } }),
    });
    const err = (await client.search("텐트").catch((e: unknown) => e)) as CoupangApiError;
    expect(err).toBeInstanceOf(CoupangApiError);
    expect(err.rCode).toBe("400");
    expect(err.message).toContain("keyword maximum length is 50");
  });

  it("keeps the gateway's code and message when the body is not the rCode envelope", async () => {
    const { client } = setup({
      transport: async () => ({ status: 200, json: { code: "ERROR", message: "keyword is too long", transactionId: "t-1" } }),
    });
    const err = (await client.search("텐트").catch((e: unknown) => e)) as CoupangApiError;
    expect(err).toBeInstanceOf(CoupangApiError);
    expect(err.rCode).toBe("unknown");
    expect(err.message).toContain("ERROR: keyword is too long");
    expect(err.message).not.toContain("t-1");
  });

  it("rejects responses whose shape does not match the schema", async () => {
    const { client } = setup({
      transport: async () => ({ status: 200, json: { rCode: "0", rMessage: "", data: { unexpected: true } } }),
    });
    await expect(client.search("텐트")).rejects.toThrow();
  });

  it("deeplink sends coupangUrls and subId and returns short URLs", async () => {
    const { client, transport } = setup();
    const links = await client.deeplink(["https://www.coupang.com/vp/products/1"]);
    expect(links[0]).toMatchObject({ originalUrl: "https://www.coupang.com/vp/products/1", shortenUrl: expect.any(String) });
    const req = transport.mock.calls[0]![0];
    expect(req.method).toBe("POST");
    expect(req.body).toEqual({ coupangUrls: ["https://www.coupang.com/vp/products/1"], subId: "test-sub" });
  });

  it("bestCategories and goldbox return product lists", async () => {
    const { client } = setup();
    expect((await client.bestCategories(1001)).length).toBeGreaterThan(0);
    expect((await client.goldbox()).length).toBeGreaterThan(0);
  });
});
