import type { ContentDb, LlmClient } from "@repo/content";
import type { CoupangClient } from "@repo/coupang";
import type { StatsClients } from "./social-stats";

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
  /** Step 12d: operator message (Telegram) for automatic approvals. Optional in tests. */
  notify?: (title: string, detail: string) => Promise<void>;
  /** Step 12d: queues a video job (the video switch starts the chain on publication). */
  enqueueVideo?: (
    name: "generate-video-script" | "generate-video-voice" | "render-video" | "upload-youtube" | "upload-threads" | "upload-instagram",
    payload: { postId: number } | { videoId: number } | { socialPostId: number } | { videoId: number; waits: number; waitId: string },
    options?: { delayMs: number },
  ) => Promise<void>;
  /** Step 14: platform clients for the daily view counts (built per run; missing keys skip the job). */
  social?: () => StatsClients;
}

export type JobDetail = Record<string, number>;
