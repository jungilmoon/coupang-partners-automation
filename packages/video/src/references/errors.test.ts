// Reference failures are stored and shown in Korean, readable by the operator (no raw zod JSON).
import { ReferenceAnalysisSchema } from "@repo/content";
import { describe, expect, it } from "vitest";
import { describeReferenceError } from "./errors";
import { GeminiApiError } from "./gemini";
import { DailyLimitError } from "./usage";
import { YoutubeApiError } from "./youtube";

const VALID = {
  hookType: "문제 제기",
  hook: "첫 2초에 불편을 보여 준다.",
  sceneCount: 6,
  avgCutSec: 2.5,
  structure: [{ role: "문제", seconds: 3 }],
  subtitleStyle: "가운데 큰 글씨",
  highlightedFeatures: ["접이식"],
  cta: "마지막에 프로필 안내",
  takeaways: ["불편을 먼저 보여 준다."],
};

const zodError = (value: unknown) => {
  const r = ReferenceAnalysisSchema.safeParse(value);
  if (r.success) throw new Error("expected a schema error");
  return r.error;
};

describe("describeReferenceError", () => {
  it("explains quoted dialogue with the Korean field name and item number", () => {
    const msg = describeReferenceError(
      zodError({ ...VALID, takeaways: ["좋다", "\"이거 하나면 주방 정리가 끝납니다 여러분\"을 따라 한다"] }),
    );
    expect(msg).toContain("형식에 맞지 않아");
    expect(msg).toContain("적용할 점 2번");
    expect(msg).toContain("대사를 따옴표로 옮겨 적음");
    expect(msg).not.toContain("{");
    expect(msg).not.toContain("custom");
  });

  it("explains missing, too long and unknown fields in Korean", () => {
    expect(describeReferenceError(zodError({ ...VALID, hook: undefined }))).toContain("훅: 값이 없음");
    expect(describeReferenceError(zodError({ ...VALID, cta: "가".repeat(201) }))).toContain("CTA: 너무 김");
    expect(describeReferenceError(zodError({ ...VALID, transcript: "x" }))).toContain("정해지지 않은 항목(transcript)");
    expect(describeReferenceError(zodError({ ...VALID, sceneCount: 0 }))).toContain("장면 수: 범위를 벗어남");
  });

  it("lists at most three problems", () => {
    const msg = describeReferenceError(zodError({}));
    expect(msg).toMatch(/외 \d+개/);
  });

  it("explains Gemini billing, rate limit and unavailable videos", () => {
    expect(describeReferenceError(new GeminiApiError("Gemini m failed: HTTP 402 RESOURCE_EXHAUSTED Your prepayment credits are depleted."))).toContain(
      "선불 크레딧",
    );
    expect(describeReferenceError(new GeminiApiError("Gemini m failed: HTTP 429 RESOURCE_EXHAUSTED quota"))).toContain("잠시 뒤");
    expect(describeReferenceError(new GeminiApiError("Gemini m failed: HTTP 400 INVALID_ARGUMENT video is private"))).toContain("비공개");
    expect(describeReferenceError(new GeminiApiError("Gemini m returned no text (finishReason SAFETY)"))).toContain("결과를 돌려주지 않");
    expect(describeReferenceError(new GeminiApiError("Gemini m failed: HTTP 500 INTERNAL boom"))).toContain("HTTP 500");
  });

  it("explains daily limits and YouTube errors", () => {
    expect(describeReferenceError(new DailyLimitError("gemini", 30))).toContain("오늘 분석 한도(30개)");
    expect(describeReferenceError(new DailyLimitError("youtube", 20))).toContain("오늘 유튜브 검색 한도(20회)");
    expect(describeReferenceError(new YoutubeApiError("YouTube API search failed: HTTP 403 quotaExceeded The request cannot be completed"))).toContain(
      "유튜브 API 할당량",
    );
    expect(describeReferenceError(new YoutubeApiError("YouTube API search failed: HTTP 400 keyInvalid bad key"))).toContain("YOUTUBE_API_KEY");
  });

  it("explains a non-JSON answer and missing keys", () => {
    expect(describeReferenceError(new SyntaxError("Unexpected token"))).toContain("JSON");
    expect(describeReferenceError(new Error("GEMINI_API_KEY is not set"))).toContain("GEMINI_API_KEY");
  });

  it("keeps other errors as they are", () => {
    expect(describeReferenceError(new Error("something else"))).toBe("something else");
    expect(describeReferenceError("plain")).toBe("plain");
  });
});
