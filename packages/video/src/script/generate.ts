// Step 11-1: published guide + reference formats → 5–7 scene short-form script (one LLM call).
// The model sees product names only (no prices); the result is validated by @repo/content.
import {
  NARRATION_CHARS_PER_SEC,
  VIDEO_SCENE_KINDS,
  VIDEO_SCRIPT_MAX_SEC,
  validateVideoScript,
  type LlmClient,
  type VideoScript,
  type VideoScriptInput,
} from "@repo/content";
import { z } from "zod";

const MAX_CHARS = VIDEO_SCRIPT_MAX_SEC * NARRATION_CHARS_PER_SEC;

export const VIDEO_SCRIPT_SYSTEM_PROMPT = [
  "당신은 구매 가이드를 세로형 숏폼(60초 이내) 대본으로 바꾸는 작가입니다.",
  "입력 JSON의 글 요약, 고르는 기준, 상품 이름만 근거로 씁니다.",
  "",
  "## 형식",
  "- hook: 첫 화면에 크게 띄울 한 줄(40자 이내). 시청자가 겪는 문제나 궁금증으로 시작합니다.",
  "- scenes: 5~7개. kind는 intro(도입), product(상품 하나), compare(상품 비교), summary(정리) 중 하나입니다.",
  "  - 첫 장면은 intro, 마지막 장면은 summary로 둡니다.",
  "  - 입력의 모든 상품을 product 장면으로 한 번씩 다루고, product 장면에만 productId를 씁니다.",
  "  - narration은 소리 내어 읽을 문장(120자 이내), caption은 화면 자막(24자 이내)입니다.",
  `  - 내레이션은 모두 합쳐 공백을 빼고 ${MAX_CHARS}자 이내로 씁니다(약 ${VIDEO_SCRIPT_MAX_SEC}초).`,
  "- references는 다른 인기 영상의 형식 분석입니다. 훅 유형, 장면 수, 컷 길이, 자막 스타일, CTA 위치만 참고하고 내용은 따라 하지 않습니다.",
  "",
  "## 고정 규칙",
  "- 가격, 할인율, 금액을 쓰지 않습니다. 영상은 오래 남지만 가격은 바뀝니다.",
  "- 상품 이름과 글 제목에 없는 숫자(용량, 크기, 시간, 평점, 리뷰 수 등)와 스펙을 만들지 않습니다.",
  "- 대가성 문구와 \"프로필 링크\" 안내는 영상 템플릿이 넣으므로 쓰지 않습니다.",
  "- productId 숫자를 내레이션이나 자막에 쓰지 않습니다. 상품은 이름이나 \"첫 번째 상품\"처럼 부릅니다.",
  "- \"최저가 보장\", \"무조건\", 효능 단정 같은 과장 표현을 쓰지 않습니다.",
].join("\n");

/**
 * Output format sent to the model: shape only. Length and count limits are in the prompt and are
 * enforced afterwards by validateVideoScript (structured outputs support few constraints).
 */
export const LlmVideoScriptSchema = z.strictObject({
  hook: z.string(),
  scenes: z
    .array(
      z.strictObject({
        kind: z.enum(VIDEO_SCENE_KINDS),
        productId: z.number().int().optional(),
        narration: z.string(),
        caption: z.string(),
      }),
    )
    .min(1),
});

/** The user turn: the facts as a fenced JSON block (the worker's mock LLM reads the same block). */
export function buildVideoScriptUserMessage(input: VideoScriptInput): string {
  const facts = {
    kind: "video-script",
    post: { title: input.post.title, summary: input.post.summary, criteria: input.post.criteria },
    products: input.products.map((p) => ({ productId: p.productId, name: p.name, isRocket: p.isRocket })),
    references: input.references,
  };
  return ["아래 JSON의 값만 근거로 숏폼 대본을 써 주세요.", "```json", JSON.stringify(facts, null, 2), "```"].join("\n");
}

export async function generateVideoScript({
  llm,
  input,
}: {
  llm: LlmClient;
  input: VideoScriptInput;
}): Promise<{ script: VideoScript; model: string }> {
  const raw = await llm.complete({
    system: VIDEO_SCRIPT_SYSTEM_PROMPT,
    user: buildVideoScriptUserMessage(input),
    schema: LlmVideoScriptSchema,
  });
  return { script: validateVideoScript(raw, input), model: llm.model };
}
