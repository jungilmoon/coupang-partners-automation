// Korean, operator-readable explanations of reference failures (stored on the row and in jobs).
import { z } from "zod";
import { GeminiApiError } from "./gemini";
import { DailyLimitError } from "./usage";
import { YoutubeApiError } from "./youtube";

const FIELD_LABELS: Record<string, string> = {
  hookType: "훅 유형",
  hook: "훅",
  sceneCount: "장면 수",
  avgCutSec: "평균 컷 길이",
  structure: "구성",
  subtitleStyle: "자막 스타일",
  highlightedFeatures: "강조한 기능",
  cta: "CTA",
  takeaways: "적용할 점",
  role: "역할",
  seconds: "길이",
};
const MAX_ISSUES = 3;

function fieldName(path: PropertyKey[]): string {
  const parts: string[] = [];
  for (const p of path) {
    if (typeof p === "number") parts[parts.length - 1] = `${parts.at(-1) ?? "항목"} ${p + 1}번`;
    else parts.push(FIELD_LABELS[String(p)] ?? String(p));
  }
  return parts.join(" ") || "전체";
}

function issueText(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return `정해지지 않은 항목(${issue.keys.join(", ")})`;
  const field = fieldName(issue.path);
  let why: string;
  if (issue.code === "custom") why = "대사를 따옴표로 옮겨 적음";
  else if (issue.code === "invalid_type") why = issue.input === undefined ? "값이 없음" : "형식이 다름";
  else if (issue.code === "too_big") why = issue.origin === "string" ? "너무 김" : issue.origin === "array" ? "개수가 너무 많음" : "범위를 벗어남";
  else if (issue.code === "too_small") why = issue.origin === "string" ? "비어 있음" : issue.origin === "array" ? "개수가 모자람" : "범위를 벗어남";
  else why = "형식이 다름";
  return `${field}: ${why}`;
}

const httpStatus = (message: string) => Number(/HTTP (\d{3})/.exec(message)?.[1] ?? 0);

export function describeReferenceError(e: unknown): string {
  if (e instanceof z.ZodError) {
    const issues = e.issues.map(issueText);
    const shown = issues.slice(0, MAX_ISSUES).join(", ");
    const more = issues.length > MAX_ISSUES ? ` 외 ${issues.length - MAX_ISSUES}개` : "";
    return `분석 결과가 형식에 맞지 않아 저장하지 않았습니다(${shown}${more}). "다시 분석"을 누르세요.`;
  }
  if (e instanceof DailyLimitError) {
    return e.provider === "youtube"
      ? `오늘 유튜브 검색 한도(${e.limit}회)를 다 썼습니다. 내일(KST) 다시 시도하세요.`
      : `오늘 분석 한도(${e.limit}개)를 다 썼습니다. 내일(KST) 다시 시도하세요.`;
  }
  if (e instanceof GeminiApiError) {
    const status = httpStatus(e.message);
    if (status === 402) return "Gemini 선불 크레딧이 부족합니다. AI Studio 결제 화면에서 충전한 뒤 다시 분석하세요.";
    if (status === 429) return "Gemini 호출이 너무 많아 거절됐습니다. 잠시 뒤 다시 분석하세요.";
    if (status === 400 || status === 403 || status === 404) {
      return `Gemini가 이 영상을 분석하지 못했습니다(비공개·연령 제한·삭제된 영상이거나 모델 이름이 틀렸을 수 있음). 원문: ${e.message}`;
    }
    if (status === 0) return `Gemini가 분석 결과를 돌려주지 않았습니다(안전 차단 등). 다시 분석하거나 다른 영상을 쓰세요. 원문: ${e.message}`;
    return `Gemini 오류(HTTP ${status})입니다. 잠시 뒤 다시 분석하세요. 원문: ${e.message}`;
  }
  if (e instanceof YoutubeApiError) {
    if (/quotaExceeded|dailyLimitExceeded/.test(e.message)) return "유튜브 API 할당량을 다 썼습니다. 내일(태평양 시간 자정 이후) 다시 시도하세요.";
    if (/keyInvalid|API key not valid|forbidden|accessNotConfigured/i.test(e.message)) {
      return `유튜브 API 키가 맞지 않거나 YouTube Data API v3가 꺼져 있습니다. 서버의 YOUTUBE_API_KEY를 확인하세요. 원문: ${e.message}`;
    }
    return `유튜브 API 오류입니다. 원문: ${e.message}`;
  }
  if (e instanceof SyntaxError) return "Gemini 답이 JSON 형식이 아니라 저장하지 않았습니다. 다시 분석하세요.";
  const message = e instanceof Error ? e.message : String(e);
  if (/^(YOUTUBE|GEMINI)_API_KEY is not set$/.test(message)) return `서버 .env.production에 ${message.split(" ")[0]}가 없습니다.`;
  return message;
}
