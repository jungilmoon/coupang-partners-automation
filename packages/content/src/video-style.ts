// How a short-form video looks. Browser-safe (the template and the admin forms use it).
export const VIDEO_STYLES = ["ad_a", "ad_b", "classic"] as const;
/** What can be chosen: the old look is only kept for videos made with it (operator decision 2026-12-31). */
export const NEW_VIDEO_STYLES = ["ad_a", "ad_b"] as const;
export const isNewVideoStyle = (v: unknown): v is (typeof NEW_VIDEO_STYLES)[number] => (NEW_VIDEO_STYLES as readonly unknown[]).includes(v);
export type VideoStyle = (typeof VIDEO_STYLES)[number];

export const VIDEO_STYLE_LABELS: Readonly<Record<VideoStyle, string>> = Object.freeze({
  ad_a: "A안 · 누끼 상품 + 대본에 맞는 실사 화면",
  ad_b: "B안 · A안 + 핵심 장면 AI 영상(유료 API 연결 시)",
  classic: "기존 방식 · 모션 그래픽",
});

export const isVideoStyle = (v: unknown): v is VideoStyle => (VIDEO_STYLES as readonly unknown[]).includes(v);
export const isAdStyle = (v: VideoStyle | null | undefined): boolean => v === "ad_a" || v === "ad_b";

/** Shown on a drawn picture of a scene and on the plan B clip: the situation is not real. */
export const AD_SCENE_LABEL = "연출된 장면 · AI 생성";

/** Shown on licensed stock footage: real, but not of this product. */
export const STOCK_SCENE_LABEL = "이해를 돕기 위한 자료 영상";

/** Said and shown on the last screen of every ad (one product only): fixed text, never the model's (2026-12-29). */
export const AD_OUTRO_TEXT = "다른 제품과 비교는 프로필 링크에서 확인하세요!";
