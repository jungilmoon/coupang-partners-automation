// Pure helpers for the template (tested without rendering).

export const msToFrames = (ms: number, fps: number) => Math.round((ms * fps) / 1000);

/** Each scene stays until the next one starts; the last one until the narration ends. */
export function sceneWindows(scenes: { startMs: number; durationMs?: number }[], voiceMs: number, fps: number) {
  return scenes.map((s, i) => {
    const from = msToFrames(s.startMs, fps);
    const end = i + 1 < scenes.length ? msToFrames(scenes[i + 1]!.startMs, fps) : msToFrames(voiceMs, fps);
    return { from, durationInFrames: Math.max(1, end - from) };
  });
}

export const SCENE_LABELS = { intro: "알아보기", product: "추천", compare: "비교 포인트", summary: "정리" } as const;

/** Pixels kept free of text: Shorts/Reels/TikTok buttons and captions sit at the bottom and right. */
export const SAFE_AREA = { top: 120, bottom: 400, left: 72, right: 170 } as const;

export const COLORS = {
  bgTop: "#0b1220",
  bgBottom: "#1b2a44",
  accent: "#ff7a1a",
  text: "#ffffff",
  muted: "#c7d2e3",
  band: "rgba(0,0,0,0.62)",
} as const;

/** Karaoke-style subtitles: index of the word being read, words timed by their length. */
export function activeWordIndex(text: string, elapsedFrames: number, durationFrames: number): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const weights = words.map((w) => [...w].length);
  const total = weights.reduce((a, b) => a + b, 0);
  const progress = Math.min(0.9999, Math.max(0, elapsedFrames / Math.max(1, durationFrames)));
  let acc = 0;
  for (let i = 0; i < words.length; i++) {
    acc += weights[i]!;
    if (progress < acc / total) return i;
  }
  return words.length - 1;
}

/** Scene entrances, rotated so neighbouring scenes never enter the same way. */
export const ENTER_STYLES = ["slide-left", "zoom", "wipe", "slide-up"] as const;
export type EnterStyle = (typeof ENTER_STYLES)[number];
export const enterStyleFor = (index: number): EnterStyle => ENTER_STYLES[index % ENTER_STYLES.length]!;

// --- Presenter (the CashPick character) ---

const BUBBLES = {
  intro: ["같이 볼까요?", "잘 골라 봐요!"],
  product: ["딱이에요!", "이거 좋아요!", "눈여겨보세요!", "추천해요!", "괜찮죠?", "놓치지 마세요!"],
  compare: ["체크하세요!", "이것도 봐요!"],
  summary: ["기억하세요!"],
} as const;

/** Short fixed interjections in the presenter's speech bubble (no numbers, no claims). */
export function bubbleFor(kind: keyof typeof BUBBLES, index: number): string {
  const list = BUBBLES[kind];
  return list[index % list.length]!;
}

/** "두께와 질감·포장 방식 확인" → ["두께와 질감", "포장 방식"]; a caption without "·" stays whole. */
export function summaryPoints(caption: string): string[] {
  if (!caption.includes("·")) return [caption.trim()];
  return caption
    .replace(/\s*확인$/, "")
    .split("·")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);
}

/** Mouth opening 0..1 from audio loudness (0..1 scale); a small floor keeps it shut in silence. */
export function mouthOpen(amplitude: number): number {
  const v = (amplitude - 0.01) * 4;
  return Math.max(0, Math.min(1, v));
}

// --- Arrows: a different motion and head on every scene ---

export const ARROW_STYLES = {
  motions: ["draw", "shoot", "zigzag", "loop", "dashed", "chevrons"],
  heads: ["triangle", "open", "double", "dot"],
} as const;
export type ArrowMotion = (typeof ARROW_STYLES.motions)[number];
export type ArrowHead = (typeof ARROW_STYLES.heads)[number];

/** Motion and head for the n-th arrow; the two cycles have different lengths, so combinations vary too. */
export function arrowFor(index: number): { motion: ArrowMotion; head: ArrowHead } {
  return {
    motion: ARROW_STYLES.motions[index % ARROW_STYLES.motions.length]!,
    head: ARROW_STYLES.heads[index % ARROW_STYLES.heads.length]!,
  };
}

/** Eyes closed for 4 frames every ~3 seconds, but never in the first half second (frame 0 is the cover). */
export const isBlinking = (frame: number) => frame >= 15 && (frame - 15) % 96 >= 92;

/** The opening cover holds still, then grows and fades out over its last 8 frames. */
export function coverExit(frame: number, coverFrames: number): { opacity: number; scale: number } {
  const OUT = 8;
  const t = Math.min(1, Math.max(0, (frame - (coverFrames - OUT)) / OUT));
  if (t <= 0) return { opacity: 1, scale: 1 };
  return { opacity: 1 - t, scale: 1 + 0.18 * t * t };
}
