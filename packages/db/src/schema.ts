// Data model from docs/plan.md "데이터 모델". Money is stored as integer KRW.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ADMIN_ROLES,
  JOB_STATUSES,
  POST_STATUSES,
  POST_TYPES,
  PRODUCT_SOURCES,
  REFERENCE_SOURCES,
  REFERENCE_STATUSES,
  TOPIC_KEYWORD_KINDS,
  TOPIC_SOURCES,
  TOPIC_STATUSES,
  SOCIAL_PLATFORMS,
  SOCIAL_POST_STATUSES,
  VIDEO_STATUSES,
} from "./labels";

const id = () => integer("id").primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const postStatus = pgEnum("post_status", POST_STATUSES);
export const postType = pgEnum("post_type", POST_TYPES);
export const topicStatus = pgEnum("topic_status", TOPIC_STATUSES);
export const topicSource = pgEnum("topic_source", TOPIC_SOURCES);
export const topicKeywordKind = pgEnum("topic_keyword_kind", TOPIC_KEYWORD_KINDS);
export const adminRole = pgEnum("admin_role", ADMIN_ROLES);
export const jobStatus = pgEnum("job_status", JOB_STATUSES);
export const productSource = pgEnum("product_source", PRODUCT_SOURCES);
export const referenceSource = pgEnum("reference_source", REFERENCE_SOURCES);
export const referenceStatus = pgEnum("reference_status", REFERENCE_STATUSES);
export const videoStatus = pgEnum("video_status", VIDEO_STATUSES);
export const socialPlatform = pgEnum("social_platform", SOCIAL_PLATFORMS);
export const socialPostStatus = pgEnum("social_post_status", SOCIAL_POST_STATUSES);

export const categories = pgTable(
  "categories",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    // Coupang best-category id (e.g. "1013" 주방용품), used by the 08:00 topic job (step 9-4).
    coupangCategoryId: text("coupang_category_id"),
  },
  // One Coupang category feeds one of ours: two would only repeat the same API call.
  (t) => [uniqueIndex("categories_coupang_category_id_key").on(t.coupangCategoryId)],
);

export const topics = pgTable(
  "topics",
  {
    id: id(),
    title: text("title").notNull(),
    keyword: text("keyword").notNull(),
    categoryId: integer("category_id").references(() => categories.id),
    source: topicSource("source").notNull(),
    status: topicStatus("status").notNull().default("pending"),
    score: real("score").notNull().default(0),
    // Score at suggestion time; `score` = base_score + category performance weight (step 8).
    baseScore: real("base_score").notNull().default(0),
    // Why the score is what it is, shown in /admin/topics.
    scoreReason: text("score_reason"),
    // Set when the 08:00 job approved the topic itself (step 9-9); null when a person approved it.
    autoApprovedAt: timestamp("auto_approved_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("topics_status_score_idx").on(t.status, t.score)],
);

// Keywords the 08:00 topic job suggests from (2026-12-21, operator-editable in
// /admin/topics/keywords): season ones per KST month, evergreen ones all year. The worker installs
// the code defaults once (settings.topic_keywords_installed_at).
export const topicKeywords = pgTable(
  "topic_keywords",
  {
    id: id(),
    kind: topicKeywordKind("kind").notNull(),
    // 1-12 for season keywords, null for evergreen ones.
    month: integer("month"),
    keyword: text("keyword").notNull(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    enabled: boolean("enabled").notNull().default(true),
    // Order within a kind and month: lower first. New keywords go to the end.
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique("topic_keywords_kind_month_keyword_key").on(t.kind, t.month, t.keyword).nullsNotDistinct(),
    check(
      "topic_keywords_month_matches_kind",
      sql`(${t.kind} = 'season' and ${t.month} between 1 and 12) or (${t.kind} = 'evergreen' and ${t.month} is null)`,
    ),
    check("topic_keywords_keyword_length", sql`char_length(${t.keyword}) between 1 and 50`),
  ],
);

export const products = pgTable("products", {
  id: id(),
  coupangProductId: text("coupang_product_id").notNull().unique(),
  name: text("name").notNull(),
  price: integer("price").notNull(),
  // Only image URLs returned by the Coupang API. Never third-party images. Manual products have none.
  imageUrl: text("image_url"),
  isRocket: boolean("is_rocket").notNull().default(false),
  categoryId: integer("category_id").references(() => categories.id),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  // Last price-check search that did not find the product. Only orders the next checks: the price
  // was not confirmed, so last_checked_at (and the basis date readers see) must not move.
  priceCheckMissedAt: timestamp("price_check_missed_at", { withTimezone: true }),
  isAvailable: boolean("is_available").notNull().default(true),
  triedByMe: boolean("tried_by_me").notNull().default(false),
  // "manual": typed in by an admin from the Coupang page before API approval (step 9-2).
  source: productSource("source").notNull().default("api"),
  // Step 11-3d: a seller or Coupang asked us not to show this product's image in videos ("블라인드").
  videoImageOptOut: boolean("video_image_opt_out").notNull().default(false),
});

export const productPrices = pgTable(
  "product_prices",
  {
    id: id(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    price: integer("price").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("product_prices_product_checked_idx").on(t.productId, t.checkedAt)],
);

export const links = pgTable("links", {
  id: id(),
  productId: integer("product_id")
    .notNull()
    .references(() => products.id, { onDelete: "cascade" }),
  deeplinkUrl: text("deeplink_url").notNull(),
  subId: text("sub_id").notNull(),
  createdAt: createdAt(),
});

export const posts = pgTable(
  "posts",
  {
    id: id(),
    type: postType("type").notNull(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    // Not in the plan's column list: needed to group reports by category and trace a post to its topic.
    categoryId: integer("category_id").references(() => categories.id),
    topicId: integer("topic_id").references(() => topics.id),
    bodyJson: jsonb("body_json").notNull(),
    status: postStatus("status").notNull().default("draft"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // Shown next to prices: "YYYY-MM-DD 기준, 변동될 수 있음".
    priceBasisDate: date("price_basis_date", { mode: "string" }),
    llmModel: text("llm_model"),
    promptVersion: integer("prompt_version"),
    // Editor's own experience memo (step 5). Numbers here are allowed by the numbers check.
    editorNotes: text("editor_notes"),
    // Who approved the post for scheduling, and when (step 5).
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("posts_status_scheduled_idx").on(t.status, t.scheduledAt)],
);

export const postProducts = pgTable(
  "post_products",
  {
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    linkId: integer("link_id").references(() => links.id),
    rank: integer("rank").notNull(),
    pros: jsonb("pros").$type<string[]>().notNull().default([]),
    cons: jsonb("cons").$type<string[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.postId, t.productId] })],
);

export const prompts = pgTable(
  "prompts",
  {
    id: id(),
    postType: postType("post_type").notNull(),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("prompts_type_version_uq").on(t.postType, t.version),
    uniqueIndex("prompts_one_active_per_type_uq").on(t.postType).where(sql`${t.isActive}`),
  ],
);

// No personal data (no IP, no user agent).
export const clicks = pgTable(
  "clicks",
  {
    id: id(),
    linkId: integer("link_id")
      .notNull()
      .references(() => links.id),
    postId: integer("post_id").references(() => posts.id),
    referrer: text("referrer"),
    clickedAt: timestamp("clicked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("clicks_post_clicked_idx").on(t.postId, t.clickedAt)],
);

export const reportDaily = pgTable(
  "report_daily",
  {
    date: date("date", { mode: "string" }).notNull(),
    subId: text("sub_id").notNull(),
    clicks: integer("clicks").notNull().default(0),
    orders: integer("orders").notNull().default(0),
    cancels: integer("cancels").notNull().default(0),
    commission: integer("commission").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.date, t.subId] })],
);

// Raw rows of the Coupang orders report (step 8): product-level, so orders can be matched to the
// posts whose /go links readers clicked.
export const reportOrders = pgTable(
  "report_orders",
  {
    id: id(),
    date: date("date", { mode: "string" }).notNull(),
    subId: text("sub_id").notNull(),
    coupangProductId: text("coupang_product_id").notNull(),
    productName: text("product_name"),
    quantity: integer("quantity").notNull().default(0),
    gmv: integer("gmv").notNull().default(0),
    commission: integer("commission").notNull().default(0),
  },
  (t) => [index("report_orders_date_product_idx").on(t.date, t.coupangProductId)],
);

// Every external API call. CoupangClient counts the last hour from here (step 3).
export const apiUsage = pgTable(
  "api_usage",
  {
    id: id(),
    provider: text("provider").notNull(),
    endpoint: text("endpoint").notNull(),
    calledAt: timestamp("called_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status").notNull(),
  },
  (t) => [index("api_usage_provider_called_idx").on(t.provider, t.calledAt)],
);

// Response cache for external APIs (step 3, approved addition to the plan's data model).
// Survives worker restarts so cached calls never count against the Coupang hourly limit.
export const apiCache = pgTable(
  "api_cache",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("api_cache_expires_idx").on(t.expiresAt)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    name: text("name").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: jobStatus("status").notNull().default("running"),
    // Sanitized: never contains API keys or request signatures.
    error: text("error"),
    // How the run started: "schedule" (cron) or "manual" (/admin/jobs, topic/editor buttons).
    trigger: text("trigger").notNull().default("schedule"),
    attempt: integer("attempt").notNull().default(1),
    // Processed counts etc., e.g. { "published": 1 }.
    detail: jsonb("detail"),
  },
  (t) => [index("jobs_name_started_idx").on(t.name, t.startedAt)],
);

// Gold box deals collected at 07:40 KST for /deals (step 7). Prices live in products.
export const deals = pgTable(
  "deals",
  {
    id: id(),
    dealDate: date("deal_date", { mode: "string" }).notNull(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    collectedAt: timestamp("collected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("deals_date_product_uq").on(t.dealDate, t.productId), index("deals_date_rank_idx").on(t.dealDate, t.rank)],
);

// id matches the Supabase Auth user id (step 5).
export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  role: adminRole("role").notNull().default("editor"),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  createdAt: createdAt(),
});

// Operator-editable limits (step 5). Exactly one row (id = 1).
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    dailyPublishLimit: integer("daily_publish_limit").notNull().default(3),
    coupangHourlyLimit: integer("coupang_hourly_limit").notNull().default(20),
    llmMonthlyBudgetKrw: integer("llm_monthly_budget_krw").notNull().default(30000),
    // Topic auto-approval (step 9-9): 0 = off. Drafts are still approved by a person.
    topicAutoApproveDaily: integer("topic_auto_approve_daily").notNull().default(0),
    topicAutoApproveMinScorePct: integer("topic_auto_approve_min_score_pct").notNull().default(70),
    // Step 12d: operator switches on the review queue and video pages (both off by default).
    draftAutoApprove: boolean("draft_auto_approve").notNull().default(false),
    videoAutoCreate: boolean("video_auto_create").notNull().default(false),
    // Step 13-1d: upload QA-passed videos to YouTube, public (off by default).
    youtubeAutoUpload: boolean("youtube_auto_upload").notNull().default(false),
    // Step 13-2: the same for Threads (video post + link reply).
    threadsAutoUpload: boolean("threads_auto_upload").notNull().default(false),
    /** Step 13-3: post QA-passed videos to Instagram Reels by themselves (off by default). */
    instagramAutoUpload: boolean("instagram_auto_upload").notNull().default(false),
    /** How new videos look: ad_a (cut-out product + AI person), ad_b (plus one paid AI clip), classic. */
    videoStyle: text("video_style").notNull().default("ad_a"),
    /** When the worker installed the default topic keywords (once; never again after an operator edits them). */
    topicKeywordsInstalledAt: timestamp("topic_keywords_installed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("settings_single_row", sql`${t.id} = 1`),
    check("settings_daily_publish_limit_range", sql`${t.dailyPublishLimit} between 1 and 10`),
    check("settings_coupang_hourly_limit_range", sql`${t.coupangHourlyLimit} between 1 and 30`),
    check("settings_llm_budget_nonnegative", sql`${t.llmMonthlyBudgetKrw} >= 0`),
    check("settings_topic_auto_approve_daily_range", sql`${t.topicAutoApproveDaily} between 0 and 3`),
    check("settings_video_style_known", sql`${t.videoStyle} in ('ad_a', 'ad_b', 'classic')`),
    check("settings_topic_auto_approve_min_score_range", sql`${t.topicAutoApproveMinScorePct} between 50 and 100`),
  ],
);

// Step 10: structure analyses of popular YouTube Shorts (text only). There is deliberately no
// column for video files, thumbnails, frames or transcripts. title/channel/views/published_at come
// from the YouTube Data API and are cleared 30 days after metadata_fetched_at (API policy).
export const videoReferences = pgTable(
  "video_references",
  {
    id: id(),
    youtubeVideoId: text("youtube_video_id").notNull(),
    source: referenceSource("source").notNull(),
    keyword: text("keyword"),
    title: text("title"),
    channelTitle: text("channel_title"),
    durationSec: integer("duration_sec"),
    viewCount: bigint("view_count", { mode: "number" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    metadataFetchedAt: timestamp("metadata_fetched_at", { withTimezone: true }),
    status: referenceStatus("status").notNull().default("pending"),
    analysis: jsonb("analysis"),
    model: text("model"),
    error: text("error"),
    createdAt: createdAt(),
    analyzedAt: timestamp("analyzed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("video_references_video_uq").on(t.youtubeVideoId), index("video_references_created_idx").on(t.createdAt)],
);

// Step 11: one short-form video per published post. script_json holds our own script (products by
// productId only, no prices). voice/video files live in object storage (R2), never in the DB, and
// no third-party media is stored anywhere.
export const videos = pgTable(
  "videos",
  {
    id: id(),
    postId: integer("post_id")
      .notNull()
      .unique()
      .references(() => posts.id, { onDelete: "cascade" }),
    // Short code said at the end of the video ("프로필 링크 → K7P") and used by /v/[code].
    code: text("code").notNull().unique(),
    scriptJson: jsonb("script_json"),
    voiceUrl: text("voice_url"),
    videoUrl: text("video_url"),
    durationSec: integer("duration_sec"),
    status: videoStatus("status").notNull().default("script"),
    llmModel: text("llm_model"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Step 11-2: narration timing per scene ({ voice, sampleRate, totalMs, scenes[] }). The audio
    // file is in R2 and voice_url holds its object key.
    voiceJson: jsonb("voice_json"),
    // Step 11-3b: the GitHub Actions run in flight (a late callback from an older run is ignored).
    renderId: text("render_id"),
    renderedAt: timestamp("rendered_at", { withTimezone: true }),
    // Step 12: { measurements, report, autoRetries } — QA of the rendered video.
    qaJson: jsonb("qa_json"),
    // Step 14: how the hook was made ("assembled" from the guide, "llm"), to compare hook types later.
    hookType: text("hook_type"),
    // Ad-style videos: the look this video is made with, and which AI pictures are already in R2.
    style: text("style").notNull().default("classic"),
    adAssets: jsonb("ad_assets"),
  },
  (t) => [
    index("videos_created_idx").on(t.createdAt),
    check("videos_style_known", sql`${t.style} in ('ad_a', 'ad_b', 'classic')`),
  ],
);

// Step 13: connected social accounts, one per platform. Tokens are AES-256-GCM encrypted with
// SOCIAL_TOKEN_KEY (never stored in plain text); expires_at is the refresh/long-lived token's end.
export const socialAccounts = pgTable("social_accounts", {
  id: id(),
  platform: socialPlatform("platform").notNull().unique(),
  externalId: text("external_id").notNull(),
  accountName: text("account_name").notNull(),
  tokenEnc: text("token_enc").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Step 13: one upload of a video to one platform (a test upload and a public one are separate rows).
export const socialPosts = pgTable(
  "social_posts",
  {
    id: id(),
    videoId: integer("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    platform: socialPlatform("platform").notNull(),
    /** private (test mode) or public. */
    visibility: text("visibility").notNull(),
    title: text("title"),
    caption: text("caption").notNull(),
    /** Step 13-1b: the tag list sent with the post (YouTube tags). */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    status: socialPostStatus("status").notNull().default("queued"),
    externalId: text("external_id"),
    url: text("url"),
    /** Step 13-1e: the link comment posted on a public YouTube upload (once per post). */
    commentId: text("comment_id"),
    error: text("error"),
    createdAt: createdAt(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [index("social_posts_video_idx").on(t.videoId, t.platform)],
);

// Step 14: per-post numbers from each platform, one snapshot per KST day (null = not provided).
// TikTok/Naver Clip rows are typed in by the operator (no API).
export const socialPostStats = pgTable(
  "social_post_stats",
  {
    id: id(),
    socialPostId: integer("social_post_id")
      .notNull()
      .references(() => socialPosts.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    shares: integer("shares"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("social_post_stats_post_date_key").on(t.socialPostId, t.date)],
);

// Ad-style videos: licensed real footage a person has looked at and picked (files in R2 `library/{id}.mp4`).
export const stockClips = pgTable(
  "stock_clips",
  {
    id: id(),
    /** Where it came from: the clip's page on the stock site. */
    page: text("page").notNull(),
    title: text("title").notNull(),
    /** What can be seen, in plain words: the script writer and the picker read this. */
    shows: text("shows").notNull(),
    durationSec: doublePrecision("duration_sec").notNull(),
    /** Where the useful part starts. */
    startSec: doublePrecision("start_sec").notNull().default(0),
    enabled: boolean("enabled").notNull().default(true),
    /** The file is really in R2 (false while an upload runs, or after one that broke off). */
    uploaded: boolean("uploaded").notNull().default(false),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stock_clips_page_key").on(t.page), check("stock_clips_times", sql`${t.durationSec} > 0 and ${t.startSec} >= 0 and ${t.startSec} < ${t.durationSec}`)],
);

// The videos still to be made by the automation (2027-01-01): one row per post published while the
// switch is on, worked through every 30 minutes until the video is made and uploaded.
export const videoTasks = pgTable("video_tasks", {
  postId: integer("post_id")
    .primaryKey()
    .references(() => posts.id, { onDelete: "cascade" }),
  /** KST day of the publication. */
  day: date("day", { mode: "string" }).notNull(),
  /** First publication; false = published again without a video. Fresh posts come first. */
  fresh: boolean("fresh").notNull().default(true),
  /** The step last started, and how often in a row. */
  step: text("step"),
  tries: integer("tries").notNull().default(0),
  nextTryAt: timestamp("next_try_at", { withTimezone: true }),
  /** How often the script could not be written or no photo could be read. */
  rejects: integer("rejects").notNull().default(0),
  /** For the nightly report: a fallback that was used. */
  note: text("note"),
  /** A finished video that waits its turn: one a day, after the day's own videos. Not worked on until then. */
  held: boolean("held").notNull().default(false),
  /** Closed: made and uploaded (error null), or given up (error = why). */
  doneAt: timestamp("done_at", { withTimezone: true }),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Step 14: /v landing visits, a bare count per video and KST day (no IP, user agent or cookie).
export const videoVisits = pgTable(
  "video_visits",
  {
    videoId: integer("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.videoId, t.date] })],
);

// Step 15: the machine's verdict next to a person's, one row per draft or video (the latest human
// decision wins), for the agreement rate shown beside the automation switches.
export const automationDecisions = pgTable(
  "automation_decisions",
  {
    id: id(),
    kind: text("kind").notNull(),
    targetId: integer("target_id").notNull(),
    autoVerdict: text("auto_verdict").notNull(),
    humanVerdict: text("human_verdict").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("automation_decisions_kind_target_idx").on(t.kind, t.targetId),
    index("automation_decisions_kind_decided_idx").on(t.kind, t.decidedAt),
    check("automation_decisions_kind", sql`${t.kind} in ('draft', 'video')`),
    check("automation_decisions_verdicts", sql`${t.autoVerdict} in ('pass', 'fail') and ${t.humanVerdict} in ('pass', 'fail')`),
  ],
);
