// @repo/content: prompts, draft generation, automatic checks (step 4)
export { DISCLOSURE_TEXT, hasDisclosure } from "./disclosure";
export { GuideDraftSchema, type GuideDraft } from "./draft-schema";
export type { DraftInput, DraftProductInput } from "./types";
export { DEFAULT_MODEL, LlmOutputError, LlmRefusalError, createAnthropicLlm, type LlmClient } from "./llm";
export { DraftValidationError, FIXED_PROMPT_RULES, LlmDraftSchema, buildUserMessage, generateDraft, validateDraft } from "./generate-draft";
export { priceLabel, renderDraftText } from "./render";
export { collectText, formatWon, similarity } from "./text";
export * from "./checks";
export {
  createPromptVersion,
  getActivePrompt,
  kstDate,
  loadDraftInput,
  loadExistingPostTexts,
  saveDraft,
  type ContentDb,
  type PostType,
} from "./db";
export {
  ALLOWED_TRANSITIONS,
  ApprovalBlockedError,
  ReviewError,
  approveDraft,
  changePostStatus,
  loadDraftForReview,
  nextPublishSlot,
  reschedulePost,
  updateDraft,
  type PriceProduct,
  type ReviewView,
} from "./review";
export {
  createTopic,
  dashboardSummary,
  listPostsByStatus,
  listProducts,
  listPrompts,
  listReviewQueue,
  listJobRuns,
  listTopics,
  PAGE_SIZE_OPTIONS,
  pagePostsByStatus,
  PRODUCTS_PAGE_SIZE,
  searchProducts,
  setTopicStatus,
  setTriedByMe,
} from "./admin-queries";
export { defaultDraftSlug, isValidSlug } from "./slug";
export {
  getCategoryPage,
  getPublishedPost,
  listCategories,
  listDeals,
  listForSitemap,
  listPublishedPosts,
  searchPublished,
  type PublicPost,
  type PublicPostType,
  type PublicProduct,
} from "./public-site";
export { isAllowedOutlink, isBotUserAgent, recordClick, resolveOutlink, sanitizeReferrer } from "./outlink";
export { buildGuideJsonLd, buildRss, serializeJsonLd } from "./seo";
export {
  categoryPerformance,
  dailySeries,
  defaultRange,
  referrerBreakdown,
  reportByCategory,
  reportByPost,
  rescoreTopics,
  toCsv,
  type DateRange,
} from "./reports";
export {
  MANUAL_SUB_ID,
  ManualInputError,
  addManualProduct,
  createCategory,
  createManualPost,
  isPartnersLink,
  listCategoryOptions,
  parseCoupangProductId,
  recheckManualPrice,
  setCategoryCoupangId,
} from "./manual-products";
export { COUPANG_BEST_CATEGORIES, isCoupangBestCategoryId, shortenProductKeyword } from "./coupang-categories";
export {
  REFERENCE_DAILY_ANALYSIS_LIMIT,
  REFERENCE_DAILY_SEARCH_LIMIT,
  REFERENCE_METADATA_TTL_DAYS,
  kstDayStart,
  referenceUsageToday,
  ReferenceAnalysisSchema,
  ReferenceInputError,
  addManualReference,
  findLongQuote,
  getReference,
  insertSearchReferences,
  listReferences,
  markReferenceAnalyzed,
  markReferenceFailed,
  parseYoutubeVideoId,
  purgeExpiredYoutubeCache,
  purgeStaleReferenceMetadata,
  resetReferenceForRetry,
  saveReferenceMetadata,
  youtubeWatchUrl,
  type ReferenceAnalysis,
  type ReferenceRow,
  type YoutubeVideoMeta,
} from "./references";
export {
  NARRATION_CHARS_PER_SEC,
  TTS_SPEAKING_RATE,
  VIDEO_CODE_ALPHABET,
  VIDEO_CODE_LENGTH,
  VIDEO_SCENE_KINDS,
  VIDEO_SCRIPT_MAX_SEC,
  VideoSceneSchema,
  VideoScriptError,
  VideoScriptSchema,
  VideoStateError,
  estimateNarrationSec,
  generateVideoCode,
  getAdminVideo,
  getPublicVideo,
  listAdminVideos,
  listPublicVideos,
  listVideoCandidatePosts,
  loadVideoScriptInput,
  markVideoFailed,
  normalizeVideoCode,
  saveVideoScript,
  validateVideoScript,
  type PublicVideo,
  type VideoReferenceFormat,
  type VideoScene,
  type VideoScript,
  type VideoScriptInput,
} from "./videos";
export { ASSEMBLED_SCRIPT_MODEL, MAX_ASSEMBLED_PRODUCTS, assembleVideoScript, sayableName, spokenProductNames, toHaeyo, withJosa } from "./video-assemble";
export {
  DEFAULT_TTS_VOICE,
  TTS_DAILY_CALL_LIMIT,
  TTS_MONTHLY_CALL_LIMIT,
  TTS_PROVIDER,
  VIDEO_VOICE_MAX_MS,
  VideoVoiceSchema,
  getVideoForVoice,
  kstMonthStart,
  saveVideoVoice,
  setVideoError,
  ttsUsage,
  videoVoiceKey,
  type VideoVoice,
} from "./videos";
export { presignR2Url, r2CredentialsFromEnv, r2Endpoint, signR2Request, type R2Credentials } from "./r2-sign";
export {
  DISCLOSURE_MIN_MS,
  END_CARD_MS,
  RENDER_FPS,
  RENDER_HEIGHT,
  RENDER_MAX_MS,
  RENDER_WIDTH,
  RenderPropsSchema,
  SUBTITLE_MAX_CHARS,
  buildRenderProps,
  isCoupangImageUrl,
  splitSubtitles,
  type RenderProps,
  type RenderSubtitle,
} from "./video-render";
export { SCENE_ICONS, pickSceneIcon, type SceneIcon } from "./video-icons";
export { BACKDROP_RULES, backdropPrompt, isKnownBackdrop } from "./video-backdrops";
export {
  RENDER_STALE_MS,
  RenderCallbackSchema,
  RenderManifestSchema,
  QA_MAX_AUTO_RETRIES,
  QaStateSchema,
  completeVideoRender,
  getVideoForQa,
  getVideoForRender,
  recentVideoNarrations,
  saveQaReport,
  type QaState,
  renderBlockReason,
  revertVideoRender,
  setProductVideoImageOptOut,
  signRenderCallback,
  startVideoRender,
  verifyRenderCallback,
  videoRenderKeys,
  type RenderCallback,
  type RenderManifest,
} from "./video-render-state";
export {
  QA_ITEM_KEYS,
  QA_ITEM_LABELS,
  QaMeasurementsSchema,
  QaReportSchema,
  analyzeAudio,
  analyzeFrames,
  evaluateQa,
  photoFindingFromText,
  textMatchRatio,
  type ProductPhotoFinding,
  type QaInput,
  type QaItem,
  type QaMeasurements,
  type QaReport,
} from "./video-qa";
export { fetchCoupangImage } from "./coupang-image";
