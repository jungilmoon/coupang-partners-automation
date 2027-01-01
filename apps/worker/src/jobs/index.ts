import type { JobName, JobPayload } from "@repo/jobs";
import { runCollectProducts } from "./collect-products";
import { runGenerateDrafts } from "./generate-drafts";
import { runGoldbox } from "./goldbox";
import { refreshProductPhotos, runPriceCheck } from "./price-check";
import { runPublishScheduled } from "./publish-scheduled";
import { runPerformanceWeekly, runSocialStats } from "./social-stats";
import { runSyncReports } from "./sync-reports";
import { runTopicSuggest } from "./topic-suggest";
import type { JobDeps, JobDetail } from "./types";

export { runCollectProducts, runGenerateDrafts, runGoldbox, runPriceCheck, runPublishScheduled, runSyncReports, runTopicSuggest };
export type { JobDeps, JobDetail };

export type JobHandler = (deps: JobDeps, payload: JobPayload) => Promise<JobDetail>;

/** Job name → handler. Payload ids are only used by the two jobs that accept them. */
export const HANDLERS: Record<JobName, JobHandler> = {
  "price-check": (deps, { postId }) => (postId === undefined ? runPriceCheck(deps) : refreshProductPhotos(deps, postId)),
  goldbox: (deps) => runGoldbox(deps),
  "topic-suggest": (deps) => runTopicSuggest(deps),
  "collect-products": (deps, p) => runCollectProducts(deps, p.topicId !== undefined ? { topicId: p.topicId } : {}),
  "generate-drafts": (deps, p) => runGenerateDrafts(deps, p.postId !== undefined ? { postId: p.postId } : {}),
  "publish-scheduled": (deps) => runPublishScheduled(deps),
  "sync-reports": (deps) => runSyncReports(deps),
  "social-stats": (deps) => runSocialStats(deps),
  "performance-weekly": (deps) => runPerformanceWeekly(deps),
};
