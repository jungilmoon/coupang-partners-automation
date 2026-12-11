// Reference clients for the worker. apps/web must not import these (eslint): only the worker calls
// YouTube and Gemini.
import type { ContentDb } from "@repo/content";
import { DEFAULT_GEMINI_MODEL, createGeminiAnalyzer, type ReferenceAnalyzer } from "./gemini";
import { createMockAnalyzer, createMockYoutubeClient } from "./mock";
import { createYoutubeClient, type YoutubeClient } from "./youtube";

export { DEFAULT_GEMINI_MODEL, GEMINI_DAILY_ANALYSIS_LIMIT, GeminiApiError, type ReferenceAnalyzer } from "./gemini";
export { MOCK_ANALYSIS, mockVideos } from "./mock";
export { describeReferenceError } from "./errors";
export { DailyLimitError, kstDayStart } from "./usage";
export { YOUTUBE_DAILY_SEARCH_LIMIT, YoutubeApiError, parseIsoDuration, type YoutubeClient } from "./youtube";

type Env = Record<string, string | undefined>;

/** Mock unless REFERENCE_MOCK is exactly "false" (same rule as COUPANG_MOCK). */
export const isReferenceMock = (env: Env) => env.REFERENCE_MOCK !== "false";

export interface ReferenceClients {
  youtube: YoutubeClient;
  analyzer: ReferenceAnalyzer;
  mock: boolean;
}

export function createReferenceClients(
  db: ContentDb,
  env: Env,
  { fetch = globalThis.fetch, now = () => new Date() }: { fetch?: (input: string, init?: RequestInit) => Promise<Response>; now?: () => Date } = {},
): ReferenceClients {
  if (isReferenceMock(env)) return { youtube: createMockYoutubeClient(), analyzer: createMockAnalyzer(), mock: true };
  return {
    youtube: createYoutubeClient({ apiKey: env.YOUTUBE_API_KEY, db, fetch, now }),
    analyzer: createGeminiAnalyzer({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL, db, fetch, now }),
    mock: false,
  };
}
