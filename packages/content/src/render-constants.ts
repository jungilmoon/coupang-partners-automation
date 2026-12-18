// Step 11-3: render constants with no imports, so the browser bundle of the Remotion template can
// use them (see ./browser.ts).
export const RENDER_FPS = 30;
export const RENDER_WIDTH = 1080;
export const RENDER_HEIGHT = 1920;
/** Shorts/Reels limit is 60 seconds. */
export const RENDER_MAX_MS = 60_000;
/** Closing "프로필 링크 → 코드" card. */
export const END_CARD_MS = 3_000;
/** The disclosure stays on screen at least this long from the first frame (rule: 3 seconds or more). */
export const DISCLOSURE_MIN_MS = 3_500;
/** One line at 56px fits the safe width (about 15 Korean characters). */
export const SUBTITLE_MAX_CHARS = 14;
/** Thumbnail-style cover at the very start of the video (narration already runs under it). */
export const COVER_MS = 1_200;
