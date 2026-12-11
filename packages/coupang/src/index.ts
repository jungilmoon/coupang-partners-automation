// @repo/coupang: the only entry point to the Coupang Partners Open API.
// Deliberately minimal: only the DB-backed factory is exported, so callers cannot swap in
// in-memory stores, a fake clock or a custom transport and bypass the limit, usage log or cache.
// Tests import internals by relative path.
export { createCoupangClientWithDb } from "./factory";
export { CACHE_TTL_MS, DEEPLINK_URL_MAX, SEARCH_KEYWORD_MAX, type CoupangClient, type ReportKind } from "./client";
export { CoupangApiError, RateLimitDeferredError } from "./errors";
export type { CoupangProduct, Deeplink, ReportRow, SearchResult } from "./schemas";
