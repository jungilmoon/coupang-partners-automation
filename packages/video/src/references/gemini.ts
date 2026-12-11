// Gemini analyzes a public YouTube video from its URL (file_data.file_uri) and returns a structure
// analysis as JSON (step 10). We never download the video: only the URL leaves our server.
import { REFERENCE_DAILY_ANALYSIS_LIMIT, ReferenceAnalysisSchema, youtubeWatchUrl, type ContentDb, type ReferenceAnalysis } from "@repo/content";
import { reserveDailyCall } from "./usage";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
/** Our cap of analyses per KST day. */
export const GEMINI_DAILY_ANALYSIS_LIMIT = REFERENCE_DAILY_ANALYSIS_LIMIT;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export class GeminiApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiApiError";
  }
}

export interface ReferenceAnalyzer {
  readonly model: string;
  analyze(videoId: string): Promise<ReferenceAnalysis>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const ANALYSIS_PROMPT = `당신은 숏폼 영상 편집 구조를 분석하는 사람입니다. 이 영상이 왜 잘 보이는지 "형식"만 분석하세요.

규칙:
- 영상의 대사, 내레이션, 자막 문장을 옮겨 적지 마세요. 따옴표로 문장을 인용하지 마세요. 모든 내용은 당신의 말로 형식을 설명합니다.
- 화면 구도나 장면을 그대로 묘사해 베끼게 하는 설명 대신, 다른 상품에도 적용할 수 있는 형식으로 일반화하세요.
- 한국어로 쓰세요. 숫자는 영상에서 관찰한 값(초, 개수)만 씁니다.
- 아래 JSON 하나만 출력하세요. 다른 키를 추가하지 마세요.

{
  "hookType": "훅 유형 (40자 이내, 예: 문제 제기, 결과 먼저 보여 주기, 질문, 비교)",
  "hook": "첫 2~3초에 시선을 잡는 방식 (200자 이내)",
  "sceneCount": 장면(컷) 수 정수,
  "avgCutSec": 평균 컷 길이(초, 소수 가능),
  "structure": [{ "role": "구간의 역할 (40자 이내, 예: 문제 상황, 제품 등장, 사용 장면, 마무리)", "seconds": 구간 길이(초) }],
  "subtitleStyle": "자막 위치, 크기, 색, 강조 방식 (200자 이내)",
  "highlightedFeatures": ["강조한 제품 기능이나 장점 (각 60자 이내, 최대 8개)"],
  "cta": "행동 유도가 나오는 위치와 방식 (200자 이내)",
  "takeaways": ["우리 영상에 적용할 형식 요령 (각 150자 이내, 1~5개)"]
}

structure는 1~12개 구간으로 나눕니다.`;

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  return JSON.parse(fenced ? fenced[1]! : text);
}

export function createGeminiAnalyzer({
  apiKey,
  model,
  db,
  fetch,
  now,
}: {
  apiKey: string | undefined;
  model: string;
  db: ContentDb;
  fetch: Fetch;
  now: () => Date;
}): ReferenceAnalyzer {
  return {
    model,
    async analyze(videoId) {
      if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
      if (!VIDEO_ID.test(videoId)) throw new Error("invalid YouTube video id");
      await reserveDailyCall(db, { provider: "gemini", endpoint: "analyze", limit: GEMINI_DAILY_ANALYSIS_LIMIT, now: now() });

      const res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ file_data: { file_uri: youtubeWatchUrl(videoId) } }, { text: ANALYSIS_PROMPT }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2, mediaResolution: "MEDIA_RESOLUTION_LOW" },
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { status?: string; message?: string };
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      } | null;
      if (!res.ok) {
        throw new GeminiApiError(`Gemini ${model} failed: HTTP ${res.status} ${body?.error?.status ?? ""} ${body?.error?.message ?? ""}`.trim());
      }
      const candidate = body?.candidates?.[0];
      const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!text.trim()) throw new GeminiApiError(`Gemini ${model} returned no text (finishReason ${candidate?.finishReason ?? "unknown"})`);
      return ReferenceAnalysisSchema.parse(extractJson(text));
    },
  };
}
