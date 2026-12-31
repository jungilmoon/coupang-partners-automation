// Browser-safe entry ("@repo/content/browser") for the Remotion template bundle: only constants
// and types, nothing that pulls in the DB client or Node modules.
export { DISCLOSURE_TEXT } from "./disclosure";
export { searchDraft, type DraftMatch } from "./draft-search";
export { fixForbiddenWords, type WordReplacement } from "./forbidden-fix";
export {
  COVER_MS,
  DISCLOSURE_MIN_MS,
  END_CARD_MS,
  RENDER_FPS,
  RENDER_HEIGHT,
  RENDER_MAX_MS,
  RENDER_WIDTH,
  SUBTITLE_MAX_CHARS,
} from "./render-constants";
export { SCENE_ICONS, type SceneIcon } from "./video-icons";
export { AD_OUTRO_TEXT, AD_SCENE_LABEL, STOCK_SCENE_LABEL, NEW_VIDEO_STYLES, isNewVideoStyle, VIDEO_STYLES, VIDEO_STYLE_LABELS, type VideoStyle } from "./video-style";
export type { RenderProps, RenderSubtitle } from "./video-render";
