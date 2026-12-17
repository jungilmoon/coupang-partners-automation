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
