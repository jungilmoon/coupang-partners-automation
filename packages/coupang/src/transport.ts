import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Clock } from "./clock";
import { authorizationHeader } from "./sign";

export interface TransportRequest {
  method: "GET" | "POST";
  path: string;
  query: URLSearchParams;
  body?: unknown;
}

export interface TransportResponse {
  status: number;
  json: unknown;
}

export type Transport = (req: TransportRequest) => Promise<TransportResponse>;

const GATEWAY = "https://api-gateway.coupang.com";

/** Real HTTP transport. Only CoupangClient may use it (rate limit, cache and usage log live there). */
export function httpTransport(opts: {
  accessKey: string;
  secretKey: string;
  clock: Clock;
  fetch?: typeof fetch;
}): Transport {
  return async (req) => {
    const query = req.query.toString();
    const authorization = authorizationHeader({
      method: req.method,
      path: req.path,
      query,
      accessKey: opts.accessKey,
      secretKey: opts.secretKey,
      now: new Date(opts.clock.now()),
    });
    const fetchFn = opts.fetch ?? globalThis.fetch;
    const res = await fetchFn(`${GATEWAY}${req.path}${query ? `?${query}` : ""}`, {
      method: req.method,
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json;charset=UTF-8",
      },
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
}

const DEFAULT_FIXTURES_DIR = fileURLToPath(new URL("../../../fixtures/coupang/", import.meta.url));

/** Serves fixtures/coupang/*.json. Never touches the network. */
export function mockTransport(fixturesDir: string = DEFAULT_FIXTURES_DIR): Transport {
  const load = (name: string): unknown =>
    JSON.parse(readFileSync(`${fixturesDir}/${name}.json`, "utf8"));

  return async (req) => {
    const route = req.path.replace(/^.*\/openapi\/v1/, "");

    if (route === "/products/search") {
      const keyword = req.query.get("keyword") ?? "";
      if (keyword === "__error__") return { status: 200, json: load("error") };
      const limit = Number(req.query.get("limit") ?? 10);
      const fixture = load("search") as { rCode: string; rMessage: string; data: { landingUrl: string; productData: Record<string, unknown>[] } };
      // Real searches often list one product twice (its options): A, A, B, B, C, C, … (from the end
      // of the fixture, where the cheap products are, so collection still finds enough of them).
      if (keyword === "__duplicates__") {
        fixture.data.productData = [...fixture.data.productData].reverse().flatMap((p) => [p, p]);
      }
      return {
        status: 200,
        json: {
          ...fixture,
          data: {
            ...fixture.data,
            productData: fixture.data.productData.slice(0, limit).map((p) => ({ ...p, keyword })),
          },
        },
      };
    }
    if (route.startsWith("/products/bestcategories/")) return { status: 200, json: load("bestcategories") };
    if (route === "/products/goldbox") return { status: 200, json: load("goldbox") };
    if (route === "/deeplink") {
      const body = req.body as { coupangUrls: string[] };
      return {
        status: 200,
        json: {
          rCode: "0",
          rMessage: "",
          data: body.coupangUrls.map((url, i) => ({
            originalUrl: url,
            shortenUrl: `https://mock-deeplink.invalid/s/${i + 1}`,
            landingUrl: `https://mock-deeplink.invalid/l/${i + 1}`,
          })),
        },
      };
    }
    const report = route.match(/^\/reports\/(clicks|orders|commission)$/);
    if (report) return { status: 200, json: load(`reports-${report[1]}`) };

    return { status: 404, json: { rCode: "404", rMessage: `mock: no fixture for ${route}`, data: null } };
  };
}
