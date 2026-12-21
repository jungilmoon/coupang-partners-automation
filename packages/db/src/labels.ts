// Single source of truth for enum values (used by schema.ts) and their Korean UI labels.

/** Post workflow, in order. needs_update goes back to in_review after edits. */
export const POST_STATUSES = [
  "topic_candidate",
  "products_collected",
  "draft",
  "in_review",
  "scheduled",
  "published",
  "needs_update",
  "unpublished",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const POST_STATUS_LABELS: Record<PostStatus, string> = {
  topic_candidate: "주제 후보",
  products_collected: "상품 수집됨",
  draft: "초안",
  in_review: "검수 대기",
  scheduled: "예약",
  published: "발행",
  needs_update: "업데이트 필요",
  unpublished: "비공개",
};

export const POST_TYPES = ["guide", "review", "deal"] as const;
export type PostType = (typeof POST_TYPES)[number];

export const POST_TYPE_LABELS: Record<PostType, string> = {
  guide: "구매 가이드",
  review: "단일 상품 리뷰",
  deal: "특가 소식",
};

/** Admin decision on a topic candidate (승인/보류/제외). */
export const TOPIC_STATUSES = ["pending", "approved", "held", "rejected"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

export const TOPIC_STATUS_LABELS: Record<TopicStatus, string> = {
  pending: "대기",
  approved: "승인",
  held: "보류",
  rejected: "제외",
};

export const TOPIC_SOURCES = ["season", "best", "performance", "manual", "evergreen"] as const;
export type TopicSource = (typeof TOPIC_SOURCES)[number];

export const TOPIC_SOURCE_LABELS: Record<TopicSource, string> = {
  season: "시즌",
  best: "베스트",
  performance: "성과",
  manual: "수동",
  evergreen: "상시",
};

/** Step 9-4 keyword lists the 08:00 topic job reads (2026-12-21: kept in the DB, edited in /admin/topics/keywords). */
export const TOPIC_KEYWORD_KINDS = ["season", "evergreen"] as const;
export type TopicKeywordKind = (typeof TOPIC_KEYWORD_KINDS)[number];

export const TOPIC_KEYWORD_KIND_LABELS: Record<TopicKeywordKind, string> = {
  season: "시즌",
  evergreen: "상시",
};

/** Where a product row came from: the Coupang API, or typed in by an admin (step 9-2). */
export const PRODUCT_SOURCES = ["api", "manual"] as const;
export type ProductSource = (typeof PRODUCT_SOURCES)[number];

export const PRODUCT_SOURCE_LABELS: Record<ProductSource, string> = {
  api: "API",
  manual: "수동",
};

export const ADMIN_ROLES = ["operator", "editor"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  operator: "운영자",
  editor: "편집자",
};

export const JOB_STATUSES = ["running", "succeeded", "failed", "deferred"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  running: "실행 중",
  succeeded: "성공",
  failed: "실패",
  deferred: "미룸(호출 한도)",
};

/** Step 10: where a reference video came from (keyword search or a pasted URL). */
export const REFERENCE_SOURCES = ["search", "manual"] as const;
export type ReferenceSource = (typeof REFERENCE_SOURCES)[number];

export const REFERENCE_SOURCE_LABELS: Record<ReferenceSource, string> = {
  search: "검색",
  manual: "직접 입력",
};

export const REFERENCE_STATUSES = ["pending", "analyzed", "failed"] as const;
export type ReferenceStatus = (typeof REFERENCE_STATUSES)[number];

export const REFERENCE_STATUS_LABELS: Record<ReferenceStatus, string> = {
  pending: "분석 대기",
  analyzed: "분석됨",
  failed: "실패",
};

/** Step 11: short-form video pipeline (script → rendering → review → distributed). */
export const VIDEO_STATUSES = ["script", "rendering", "in_review", "distributed", "failed"] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const VIDEO_STATUS_LABELS: Record<VideoStatus, string> = {
  script: "대본",
  rendering: "렌더링 중",
  in_review: "완성(검수 대기)",
  distributed: "배포됨",
  failed: "실패",
};

/** Step 13: social channels (TikTok and Naver Clip are manual upload kits, not accounts). */
/** tiktok and naver_clip are posted by hand from the upload kit (step 13-4): no API, records only. */
export const SOCIAL_PLATFORMS = ["youtube", "instagram", "threads", "tiktok", "naver_clip"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  youtube: "유튜브 쇼츠",
  instagram: "인스타그램 릴스",
  threads: "스레드",
  tiktok: "틱톡",
  naver_clip: "네이버 클립",
};
/** Platforms posted by hand with the upload kit. */
export const MANUAL_SOCIAL_PLATFORMS = ["tiktok", "naver_clip"] as const;
export type ManualSocialPlatform = (typeof MANUAL_SOCIAL_PLATFORMS)[number];

/** deleted: taken down on the platform from the admin (step 13-2, Threads has no private mode). */
export const SOCIAL_POST_STATUSES = ["queued", "uploading", "published", "failed", "deleted"] as const;
export type SocialPostStatus = (typeof SOCIAL_POST_STATUSES)[number];
export const SOCIAL_POST_STATUS_LABELS: Record<SocialPostStatus, string> = {
  queued: "대기",
  uploading: "올리는 중",
  published: "올라감",
  failed: "실패",
  deleted: "삭제됨",
};
