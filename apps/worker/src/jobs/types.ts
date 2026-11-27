import type { ContentDb, LlmClient } from "@repo/content";
import type { CoupangClient } from "@repo/coupang";

/** Everything a job needs, injected so jobs run against PGlite + mock Coupang in tests. */
export interface JobDeps {
  db: ContentDb;
  coupang: CoupangClient;
  llm: LlmClient;
  now: () => Date;
  /** Drops the public-site cache in apps/web (POST /api/revalidate). */
  revalidate: () => Promise<void>;
  /** Coupang Partners Sub ID stored on every new link. */
  subId: string;
}

export type JobDetail = Record<string, number>;
