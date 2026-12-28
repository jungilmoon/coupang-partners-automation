// Ad-style script (2026-12-29): Claude writes the narration and the shot list in one call. The result
// must pass the same checks as every script (no prices, invented numbers or forbidden words) plus the
// ad rules; a rejected answer is sent back once with the reasons.
import {
  AD_HOOK_MAX,
  AD_HOOK_NARRATION_MAX,
  AD_PEOPLE,
  AD_PLACES,
  VIDEO_SCENE_KINDS,
  VideoScriptError,
  adScriptIssues,
  sayableName,
  spokenProductNames,
  validateVideoScript,
  type LlmClient,
  type VideoScript,
  type VideoScriptInput,
} from "@repo/content";
import { z } from "zod";

/** 5–7 scenes with an opening and a closing scene leave room for five products. */
export const AD_MAX_PRODUCTS = 5;
const ATTEMPTS = 2;
/** Non-space characters for the whole narration: about 25 seconds at the 1.5x voice. */
const TARGET_CHARS = 210;

export const AD_SCRIPT_SYSTEM_PROMPT = [
  "당신은 15~30초 세로형 광고 영상의 대본과 촬영 콘티를 쓰는 카피라이터입니다.",
  "입력 JSON의 글 요약, 고르는 기준, 상품별 추천 대상과 장점만 근거로 씁니다.",
  "",
  "## 이야기",
  "1. 첫 장면(intro): 3초 안에 멈추게 하는 후킹입니다. 누구나 겪는 짜증 나는 순간이나 뜻밖의 질문을 바로 던집니다. 인사, 소개, \"알아볼게요\"로 시작하지 않습니다.",
  "2. 가운데 장면: 상품마다 product 장면 하나. 그 상품이 풀어 주는 문제나 쓰는 순간을 먼저 말하고 상품 이름을 부릅니다. 상품이 적으면 쓰는 모습이나 고르는 기준을 보여 주는 compare 장면을 더해 모두 5~7개로 맞춥니다.",
  "3. 마지막 장면(summary): 고를 때 기억할 한 가지를 짧게 정리합니다.",
  "",
  "## 말투",
  "- 친구에게 말하듯 짧은 해요체로 씁니다. 한 장면은 한두 문장이고, 한 문장은 짧을수록 좋습니다.",
  "- 앞 장면과 뒤 장면이 이어지게 씁니다. 같은 문장 틀을 되풀이하지 않습니다.",
  "- 눈에 보이는 말로 씁니다(\"편리합니다\"보다 \"한 장으로 싹 닦여요\"처럼). 단, 입력에 근거가 있는 내용만 씁니다.",
  "",
  "## 형식",
  `- hook: 표지와 첫 화면에 크게 띄울 문구. ${AD_HOOK_MAX}자 이내.`,
  `- 첫 장면 narration은 공백을 빼고 ${AD_HOOK_NARRATION_MAX}자 이내(3초)입니다. 전체 narration은 공백을 빼고 ${TARGET_CHARS}자 안팎으로 씁니다.`,
  "- 입력의 모든 상품을 product 장면으로 정확히 한 번씩 다룹니다. productId는 product 장면에만 씁니다.",
  "- product 장면의 narration에는 입력의 sayName을 글자 그대로 넣고, caption에는 shortName을 그대로 씁니다. 다른 장면의 caption은 24자 이내입니다.",
  "",
  "## 촬영 콘티(ad)",
  `- person: ${Object.keys(AD_PEOPLE).join(", ")} 중 하나. place: ${Object.keys(AD_PLACES).join(", ")} 중 하나. person은 상품 대상과 어긋나지 않으면 입력의 suggestedPerson을 씁니다. place는 상품을 실제로 쓰는 곳으로 고릅니다. 영상 전체가 같은 사람, 같은 장소입니다.`,
  "- shots: 장면 수와 똑같은 개수. start와 end는 1초 사이의 두 순간이고, 자세나 손만 달라집니다. 영어 한 문장씩, 숫자 없이 씁니다.",
  "  예) start: \"She presses a folded white paper towel onto a soup spill on the counter with her left hand\" / end: \"She has slid the folded paper towel to the right and the counter behind it is clean\"",
  "- motion: 닦기·젓기처럼 되풀이되는 동작은 loop, 놀라거나 웃는 변화는 once.",
  "- 첫 장면은 문제가 터진 순간과 큰 표정, 가운데 장면은 그 종류의 물건을 실제로 쓰는 손과 몸(편안하거나 만족한 표정을 문장에 넣습니다), 마지막 장면은 만족한 표정입니다.",
  "- cover: 썸네일. 카메라를 보는 큰 표정과 분명한 손동작 하나를 씁니다.",
  "- heroScene: 물건을 쓰는 모습이 가장 잘 보이는 장면 번호(0부터, 첫 장면과 마지막 장면은 안 됨).",
  "- 손에 드는 물건은 장면마다 하나, 손동작은 단순하게 씁니다(닦기, 붙이기, 들어 보이기, 펼치기).",
  "- 물건은 상표 없는 평범한 것으로 씁니다. 상품 이름, 상표, 글자, 어린이, 유명인을 쓰지 않습니다.",
  "",
  "## 고정 규칙",
  "- 가격, 할인, 금액을 쓰지 않습니다. 입력 상품 이름과 글 제목에 없는 숫자를 쓰지 않습니다.",
  "- 직접 써 본 것처럼 말하지 않습니다. \"최저가\", \"무조건\", \"최고\", 효능 단정 같은 과장을 쓰지 않습니다.",
  "- 대가성 문구와 \"프로필 링크\" 안내는 영상 템플릿이 넣으므로 쓰지 않습니다. productId 숫자를 말하지 않습니다.",
].join("\n");

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** Shape only; lengths and wording are checked afterwards. */
export const LlmAdScriptSchema = z.strictObject({
  hook: z.string(),
  scenes: z
    .array(z.strictObject({ kind: z.enum(VIDEO_SCENE_KINDS), productId: z.number().int().optional(), narration: z.string(), caption: z.string() }))
    .min(1),
  ad: z.strictObject({
    person: z.enum(keys(AD_PEOPLE)),
    place: z.enum(keys(AD_PLACES)),
    cover: z.string(),
    shots: z.array(z.strictObject({ start: z.string(), end: z.string(), motion: z.enum(["loop", "once"]) })).min(1),
    heroScene: z.number().int(),
  }),
});

export function buildAdScriptUserMessage(input: VideoScriptInput, issues: string[] = []): string {
  const short = shortNames(input);
  const people = Object.keys(AD_PEOPLE);
  const facts = {
    kind: "ad-script",
    // Rotates by post, so the channel does not show one face only.
    suggestedPerson: people[input.post.id % people.length],
    post: { title: input.post.title, summary: input.post.summary, criteria: input.post.criteria },
    products: input.products.map((p) => ({
      productId: p.productId,
      name: p.name,
      shortName: short[p.productId],
      sayName: sayableName(short[p.productId]!),
      isRocket: p.isRocket,
      bestFor: p.bestFor,
      pros: p.pros,
    })),
  };
  return [
    "아래 JSON의 값만 근거로 광고 대본과 콘티를 써 주세요.",
    "```json",
    JSON.stringify(facts, null, 2),
    "```",
    ...(issues.length ? ["", "앞서 쓴 대본은 아래 이유로 쓸 수 없었습니다. 모두 고쳐서 처음부터 다시 써 주세요.", ...issues.map((i) => `- ${i}`)] : []),
  ].join("\n");
}

function shortNames(input: VideoScriptInput): Record<number, string> {
  const names = spokenProductNames(input.products.map((p) => p.name), input.post.title);
  return Object.fromEntries(input.products.map((p, i) => [p.productId, [...names[i]!].slice(0, 24).join("").trim()]));
}

export async function generateAdScript({ llm, input }: { llm: LlmClient; input: VideoScriptInput }): Promise<{ script: VideoScript; model: string }> {
  if (input.products.length === 0 || input.products.length > AD_MAX_PRODUCTS) {
    throw new VideoScriptError(`광고형 대본은 상품 1~${AD_MAX_PRODUCTS}개인 글만 만들 수 있습니다(지금 ${input.products.length}개).`);
  }
  const short = shortNames(input);
  const spokenNames = Object.fromEntries(Object.entries(short).map(([id, n]) => [id, sayableName(n)]));
  let issues: string[] = [];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const raw = LlmAdScriptSchema.safeParse(await llm.complete({ system: AD_SCRIPT_SYSTEM_PROMPT, user: buildAdScriptUserMessage(input, issues), schema: LlmAdScriptSchema }));
    if (!raw.success) {
      issues = raw.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
      continue;
    }
    // The name on the card is ours, not the model's.
    const scenes = raw.data.scenes.map((s) => (s.productId !== undefined && short[s.productId] ? { ...s, caption: short[s.productId]! } : s));
    try {
      const script = validateVideoScript({ ...raw.data, scenes }, input);
      issues = adScriptIssues(script, { productNames: input.products.map((p) => p.name), spokenNames });
      if (issues.length === 0) return { script, model: llm.model };
    } catch (e) {
      if (!(e instanceof VideoScriptError)) throw e;
      issues = e.issues;
    }
  }
  throw new VideoScriptError(issues);
}
