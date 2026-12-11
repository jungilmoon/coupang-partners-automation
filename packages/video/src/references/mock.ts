// Mock YouTube and Gemini for local runs and tests (REFERENCE_MOCK). No network, no usage records.
import type { ReferenceAnalysis, YoutubeVideoMeta } from "@repo/content";
import type { ReferenceAnalyzer } from "./gemini";
import type { YoutubeClient } from "./youtube";

/** 8 fake videos per keyword: durations 20..76s (6 of them <= 60s) so the 60s filter matters, views descending. */
export function mockVideos(keyword: string): YoutubeVideoMeta[] {
  let h = 0;
  for (const ch of keyword) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: 8 }, (_, i) => ({
    videoId: `mock${h.toString(36).padStart(5, "0").slice(-5)}${String(i).padStart(2, "0")}`,
    title: `${keyword} 숏폼 예시 ${i + 1}`,
    channelTitle: "mock 채널",
    durationSec: 20 + i * 8,
    viewCount: (8 - i) * 10_000,
    publishedAt: new Date("2026-11-01T00:00:00Z"),
  }));
}

export function createMockYoutubeClient(): YoutubeClient {
  const known = new Map<string, YoutubeVideoMeta>();
  return {
    async searchShorts(keyword) {
      const videos = mockVideos(keyword);
      for (const v of videos) known.set(v.videoId, v);
      return videos;
    },
    async getVideos(ids) {
      return ids.map(
        (id) =>
          known.get(id) ?? { videoId: id, title: "붙여넣은 mock 영상", channelTitle: "mock 채널", durationSec: 40, viewCount: 1000, publishedAt: null },
      );
    },
  };
}

export const MOCK_ANALYSIS: ReferenceAnalysis = {
  hookType: "문제 제기",
  hook: "첫 2초에 불편한 상황을 보여 주고 바로 해결 장면으로 넘어간다.",
  sceneCount: 6,
  avgCutSec: 2.5,
  structure: [
    { role: "문제 상황", seconds: 3 },
    { role: "제품 등장", seconds: 3 },
    { role: "사용 장면", seconds: 9 },
    { role: "마무리와 안내", seconds: 3 },
  ],
  subtitleStyle: "화면 가운데 굵은 흰 글씨, 핵심 단어만 노란색",
  highlightedFeatures: ["보관이 쉬움", "한 손 조작"],
  cta: "마지막 3초에 프로필 링크 안내 자막",
  takeaways: ["불편을 먼저 보여 준다.", "컷을 2~3초로 짧게 유지한다."],
};

export function createMockAnalyzer(): ReferenceAnalyzer {
  return { model: "mock-analyzer", analyze: async () => structuredClone(MOCK_ANALYSIS) };
}
