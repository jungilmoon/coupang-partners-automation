import type { z } from "zod";
import type { Clock } from "./clock";
import { CoupangApiError } from "./errors";
import { RateLimiter } from "./rate-limit";
import {
  deeplinkDataSchema,
  envelopeSchema,
  productListSchema,
  reportDataSchema,
  searchDataSchema,
  type CoupangProduct,
  type Deeplink,
  type ReportRow,
  type SearchResult,
} from "./schemas";
import type { CacheStore, UsageStore } from "./stores";
import type { Transport, TransportRequest, TransportResponse } from "./transport";

const BASE = "/v2/providers/affiliate_open_api/apis/openapi/v1";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Cache lifetimes. Reports are never cached. Frozen: exported, so it must not be tunable at runtime. */
export const CACHE_TTL_MS = Object.freeze({
  search: DAY,
  bestcategories: DAY,
  goldbox: HOUR,
  deeplink: 30 * DAY,
} as const);

export type ReportKind = "clicks" | "orders" | "commission";

export interface CoupangClientOptions {
  transport: Transport;
  usage: UsageStore;
  cache: CacheStore;
  clock: Clock;
  subId: string;
  hourlyLimit: number;
  maxWaitMs: number;
  /** Decides api_usage.provider: "coupang-mock" when true, otherwise "coupang". */
  isMock: boolean;
}

interface RequestSpec<S extends z.ZodType> {
  endpoint: string;
  req: TransportRequest;
  schema: S;
  ttlMs?: number;
}

/**
 * The only way to call the Coupang Partners Open API.
 * Every call: cache → rate limit (waits) → api_usage record → send → validate → cache.
 * There is intentionally no option to bypass the limit or the cache.
 * Internals use ES #private fields so they cannot be swapped at runtime.
 */
/** Longest search keyword Coupang accepts (confirmed against the real API, 2026-12-11). */
export const SEARCH_KEYWORD_MAX = 50;
/** Coupang answers rCode 400 "URL count should be less than or equal 20" above this. */
export const DEEPLINK_URL_MAX = 20;

export class CoupangClient {
  readonly isMock: boolean;
  readonly hourlyLimit: number;
  readonly #opts: CoupangClientOptions;
  readonly #provider: string;
  readonly #limiter: RateLimiter;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(opts: CoupangClientOptions) {
    this.#opts = opts;
    this.isMock = opts.isMock;
    this.hourlyLimit = opts.hourlyLimit;
    // Derived, not injectable: real calls can never be counted under the mock quota.
    this.#provider = opts.isMock ? "coupang-mock" : "coupang";
    this.#limiter = new RateLimiter({
      provider: this.#provider,
      usage: opts.usage,
      clock: opts.clock,
      hourlyLimit: opts.hourlyLimit,
      maxWaitMs: opts.maxWaitMs,
    });
  }

  search(keyword: string, { limit = 10 }: { limit?: number } = {}): Promise<SearchResult> {
    // Coupang answers rCode 400 "keyword maximum length is 50": refuse before spending a call.
    if (keyword.length > SEARCH_KEYWORD_MAX) {
      return Promise.reject(new Error(`Coupang search keyword must be at most ${SEARCH_KEYWORD_MAX} characters (got ${keyword.length})`));
    }
    return this.#request({
      endpoint: "search",
      req: this.#get("/products/search", { keyword, limit: String(limit), subId: this.#opts.subId }),
      schema: searchDataSchema,
      ttlMs: CACHE_TTL_MS.search,
    });
  }

  bestCategories(categoryId: number, { limit = 20 }: { limit?: number } = {}): Promise<CoupangProduct[]> {
    return this.#request({
      endpoint: "bestcategories",
      req: this.#get(`/products/bestcategories/${categoryId}`, { limit: String(limit), subId: this.#opts.subId }),
      schema: productListSchema,
      ttlMs: CACHE_TTL_MS.bestcategories,
    });
  }

  goldbox(): Promise<CoupangProduct[]> {
    return this.#request({
      endpoint: "goldbox",
      req: this.#get("/products/goldbox", { subId: this.#opts.subId }),
      schema: productListSchema,
      ttlMs: CACHE_TTL_MS.goldbox,
    });
  }

  /** Converts coupang.com URLs into partner links tagged with the Sub ID. */
  deeplink(coupangUrls: string[]): Promise<Deeplink[]> {
    if (coupangUrls.length > DEEPLINK_URL_MAX) {
      return Promise.reject(new Error(`Coupang deeplink accepts at most ${DEEPLINK_URL_MAX} URLs per call (got ${coupangUrls.length})`));
    }
    return this.#request({
      endpoint: "deeplink",
      req: {
        method: "POST",
        path: `${BASE}/deeplink`,
        query: new URLSearchParams(),
        body: { coupangUrls, subId: this.#opts.subId },
      },
      schema: deeplinkDataSchema,
      ttlMs: CACHE_TTL_MS.deeplink,
    });
  }

  /** Dates as yyyyMMdd. Updated daily around 15:00 KST. */
  reports(kind: ReportKind, range: { startDate: string; endDate: string }): Promise<ReportRow[]> {
    return this.#request({
      endpoint: `reports/${kind}`,
      req: this.#get(`/reports/${kind}`, { startDate: range.startDate, endDate: range.endDate }),
      schema: reportDataSchema,
    });
  }

  #get(route: string, params: Record<string, string>): TransportRequest {
    return { method: "GET", path: `${BASE}${route}`, query: new URLSearchParams(params) };
  }

  async #request<S extends z.ZodType>(spec: RequestSpec<S>): Promise<z.infer<S>> {
    const { clock, cache, usage, transport } = this.#opts;
    const provider = this.#provider;
    const key =
      spec.ttlMs === undefined
        ? undefined
        : // The path is part of the key: bestcategories carries its category id there, not in the query.
          `${provider}:${spec.endpoint}:${spec.req.path.slice(BASE.length)}?${spec.req.query.toString()}:${JSON.stringify(spec.req.body ?? null)}`;

    if (key) {
      const cached = await cache.get(key, new Date(clock.now()));
      if (cached !== undefined) return spec.schema.parse(cached);
    }

    // Serialize limit check + usage record + send so concurrent calls cannot overshoot the limit.
    // The usage row is written BEFORE sending: if it cannot be written, nothing is sent,
    // so every real call is always counted (fail safe).
    const res = await this.#exclusive(async (): Promise<TransportResponse> => {
      await this.#limiter.acquire(spec.endpoint);
      await usage.record({ provider, endpoint: spec.endpoint, calledAt: new Date(clock.now()), status: "sent" });
      return transport(spec.req);
    });

    const envelope = envelopeSchema.safeParse(res.json);
    const rCode = envelope.success ? envelope.data.rCode : "unknown";
    // Not the { rCode, rMessage, data } envelope: keep the gateway's own short error text (e.g.
    // { code: "ERROR", message: "..." }) so failures can be diagnosed. It never holds our keys.
    const rMessage = envelope.success ? envelope.data.rMessage : gatewayMessage(res.json);
    if (res.status < 200 || res.status >= 300 || !envelope.success || rCode !== "0") {
      throw new CoupangApiError({ endpoint: spec.endpoint, httpStatus: res.status, rCode, rMessage });
    }

    const data = spec.schema.parse(envelope.data.data);
    if (key && spec.ttlMs !== undefined) {
      await cache.set(key, data, new Date(clock.now() + spec.ttlMs));
    }
    return data;
  }

  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => undefined);
    return run;
  }
}

/** "code: message" from a non-envelope JSON body, at most 200 characters; null if there is none. */
function gatewayMessage(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const body = json as Record<string, unknown>;
  const text = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
  const parts = [body.code, body.message, body.rCode, body.rMessage].map(text).filter((v) => v.length > 0);
  if (parts.length > 0) return parts.join(": ").slice(0, 200);
  // Unknown shape: name its fields (not their values) so the log still says what came back.
  const keys = Object.keys(body).slice(0, 10);
  return keys.length > 0 ? `unexpected body (fields: ${keys.join(", ")})` : null;
}
