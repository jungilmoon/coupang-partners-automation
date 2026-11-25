import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "./clock";
import { httpTransport } from "./transport";

describe("httpTransport", () => {
  it("sends a signed request to the Coupang gateway with the query string and JSON body", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ rCode: "0", data: [] }), { status: 200 }));
    const transport = httpTransport({
      accessKey: "ak",
      secretKey: "sk",
      clock: new FakeClock(Date.parse("2026-11-26T00:15:00Z")),
      fetch: fetchFn,
    });

    const res = await transport({
      method: "POST",
      path: "/v2/providers/affiliate_open_api/apis/openapi/v1/deeplink",
      query: new URLSearchParams(),
      body: { coupangUrls: ["https://www.coupang.com/vp/products/1"], subId: "s" },
    });

    expect(res).toEqual({ status: 200, json: { rCode: "0", data: [] } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api-gateway.coupang.com/v2/providers/affiliate_open_api/apis/openapi/v1/deeplink");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toMatch(
      /^CEA algorithm=HmacSHA256, access-key=ak, signed-date=261126T001500Z, signature=[0-9a-f]{64}$/,
    );
    expect(headers.get("Content-Type")).toBe("application/json;charset=UTF-8");
    expect(JSON.parse(String(init.body))).toEqual({ coupangUrls: ["https://www.coupang.com/vp/products/1"], subId: "s" });
  });

  it("appends the query string to GET requests", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 }));
    const transport = httpTransport({ accessKey: "ak", secretKey: "sk", clock: new FakeClock(0), fetch: fetchFn });
    await transport({
      method: "GET",
      path: "/v2/providers/affiliate_open_api/apis/openapi/v1/products/goldbox",
      query: new URLSearchParams({ subId: "s" }),
    });
    const [url] = fetchFn.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api-gateway.coupang.com/v2/providers/affiliate_open_api/apis/openapi/v1/products/goldbox?subId=s");
  });
});
