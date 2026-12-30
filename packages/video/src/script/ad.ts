// Ad-style script (2026-12-29): one product, one short story. Claude writes the narration, the big
// screen text and the shot list in one call; the scene order is fixed here. The result
// must pass the same checks as every script (no prices, invented numbers or forbidden words) plus the
// ad rules; a rejected answer is sent back once with the reasons.
import {
  AD_CAPTION_MAX,
  AD_FRAMES,
  AD_HOOK_MAX,
  AD_HOOK_NARRATION_MAX,
  AD_NARRATION_MAX,
  AD_PEOPLE,
  AD_PLACES,
  AD_SCENES,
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

const ATTEMPTS = 2;

export const AD_SCRIPT_SYSTEM_PROMPT = [
  "당신은 약 20초 세로형 광고 영상의 대본과 촬영 콘티를 쓰는 카피라이터입니다. 상품 하나로 짧은 이야기 한 편을 만듭니다.",
  "입력 JSON의 글 요약, 고르는 기준, 상품 이름, 추천 대상, 장점만 근거로 씁니다.",
  "",
  "## 먼저 이야기를 정합니다 (story)",
  "- 한 사람이 한 자리에서 겪는 일 하나를 한 문장으로 씁니다. 무슨 일이 터졌고, 하던 방법은 왜 불편하고, 그래서 무엇을 써서 어떻게 끝났는지입니다.",
  "- 이 상품이 바로 풀어 주는 일이어야 합니다. 처음에 터진 그 일이 마지막에 해결되어야 합니다. 중간에 다른 문제로 바꾸지 않습니다.",
  "",
  "## 대본 (순서 고정, scenes의 키)",
  "1. hook(후킹): 누구나 겪는 그 순간을 말을 걸듯 던집니다. 예) \"요리하다 보면 꼭 이런 순간 있죠?\"",
  "2. worse(상황): 그 순간 눈앞에 벌어진 일을 짝을 맞춘 두 마디로 보여 줍니다. 예) \"국물은 흐르고, 기름은 튀고\"",
  "3. problem(하던 방법): 그래서 늘 하던 방법을 쓰자니 왜 불편한지. 다른 상표를 깎아내리지 않습니다. 예) \"행주로 닦자니 빨기도 번거롭고\"",
  "4. useStart(집기): 그 불편을 받아서 방향을 바꿉니다. 예) \"이럴 땐 한 장 톡 뜯어서\"",
  "5. use(쓰기): 4번 문장을 이어서 끝맺습니다. 1번의 일이 해결된 모습입니다. 동작이 눈에 보이게 공백을 빼고 10~15자로 씁니다. 예) \"쓱쓱 닦아서 그냥 버리면 끝!\"",
  "6. reveal(상품 공개): 이런 순간에 쓰기 좋은 상품을 권합니다. 여기서 처음 상품 이름을 부릅니다. 예) \"바로, 모나리자 다용도!\"",
  "7. feature(특징): 이 이야기에 어울리는 특징 하나로 마무리합니다. 상품 이름에 매수, 개수, 용량, 길이가 있으면 그 숫자를 씁니다. 예) narration \"250매씩 12롤이라 넉넉해요.\" / caption \"250매 × 12롤\". 단위까지 상품 이름에 적힌 그대로 아라비아 숫자로 씁니다. 곱하기 기호(×)는 숫자와 숫자를 이을 때만 씁니다.",
  "",
  "## 문장",
  "- 일곱 줄을 이어 읽으면 한 사람이 단숨에 말하는 이야기여야 합니다. 앞 문장이 뒤 문장의 이유가 되고, 한 줄을 빼면 말이 끊겨야 합니다.",
  "- 2~4번은 \"~하고\", \"~하자니\", \"~해서\"처럼 다음 줄로 넘어가는 끝맺음을 씁니다. 5번에서 시원하게 끊습니다.",
  "- 친구에게 말하듯 짧고 리듬 있게, 눈에 보이는 말로 씁니다. 같은 낱말과 같은 끝맺음을 되풀이하지 않습니다.",
  "- 입력에 근거가 있는 내용만 씁니다. 6번 전에는 상품 이름을 말하지 않습니다.",
  "",
  "## 형식",
  `- hook(맨 위 항목): 썸네일에 크게 띄울 문구. ${AD_HOOK_MAX}자 이내. hook 장면의 narration과 똑같이 쓰지 않습니다.`,
  `- narration은 읽는 말, caption은 화면에 크게 띄울 글입니다. caption은 narration과 같은 내용을 ${AD_CAPTION_MAX}자 이내로 줄인 것이고, 앞부분은 작게 뒷부분은 크게 두 줄로 나뉘어 나옵니다(나누는 것은 템플릿이 하므로 줄바꿈이나 빗금을 넣지 않습니다).`,
  "- 소리를 끄고 caption만 읽어도 이야기가 이어져야 합니다.",
  `- hook 장면 narration은 공백을 빼고 ${AD_HOOK_NARRATION_MAX}자 이내, 전체 narration은 공백을 빼고 90~110자(최대 ${AD_NARRATION_MAX}자)입니다.`,
  "- reveal의 narration에는 입력의 sayName을 글자 그대로 넣고, caption에는 shortName을 그대로 씁니다.",
  "",
  "## 촬영 콘티 (frames)",
  "카메라를 한 번도 옮기지 않고 찍은 연속 사진 일곱 장입니다. 같은 사람, 같은 자리, 같은 옷입니다. 각 사진은 바로 앞 사진에서 1초 뒤이고, 앞 사진을 보고 이어 그립니다.",
  "- shock: 일이 막 터진 순간. 깜짝 놀란 얼굴. 쏟거나 튄 것은 자국만 그리고, 쏟아진 그릇·냄비·컵은 그리지 않습니다(\"nothing else on the counter\"). 해결할 물건도 아직 보이지 않습니다.",
  "- worse: 벌어진 일이 조금 더 번진 모습을 내려다보며 난감한 얼굴. 쏟아진 것의 색은 shock과 같게 씁니다(\"the same orange soup spill\").",
  "- oldWay: 하던 방법의 물건 하나를 한 손에만 들고 찌푸린 얼굴. 다른 손은 비워서 앞에 내려놓습니다. 물건은 회색·베이지·크림색·남색 옷과 헷갈리지 않게 노랑, 초록, 빨강 같은 또렷한 색으로 씁니다. 벌어진 일은 그대로 있습니다.",
  "- pick: 그 물건을 놓고, 새 물건을 손에 들어 보이는 밝은 얼굴. 벌어진 일은 그대로 있습니다. 휴지·키친타올·천처럼 부드러운 물건은 윗모서리를 한 손으로 집어 부드럽게 늘어뜨리고, 얇고 폭신하고 살짝 구겨진 모습을 씁니다.",
  "- use: 새 물건으로 벌어진 일을 절반쯤 해결한 순간. 손이 지나간 쪽은 말끔하고 다른 쪽 절반은 아직 그대로입니다. 어느 쪽이 말끔하고 어느 쪽에 남았는지 씁니다.",
  "- useMore: 같은 동작이 끝난 순간. 벌어진 일이 자국 하나 없이 사라졌습니다.",
  "- done: 말끔해진 자리에서 두 손을 모으거나 내려놓고 카메라를 보며 활짝 웃는 얼굴. 손에 아무것도 없습니다.",
  "- 각 문장은 영어 한 문장이고 숫자 없이, 띄어쓰기를 포함해 220자 이내로 짧게 씁니다. 얼굴 표정, 두 손의 위치, 손에 든 물건, 눈앞에 놓인 것을 매번 다시 씁니다. 사라진 것은 \"the counter is clean\"처럼 씁니다.",
  "  예) oldWay: \"She pinches one yellow dish cloth by its corner in her right hand and frowns at it, her left hand rests empty on the counter, the same orange soup spill still on the counter in front of her\"",
  "  예) pick: \"She holds up one thin soft white paper towel by its corner in her right hand, drooping with light wrinkles, and smiles brightly, her left hand rests on the counter, the same orange soup spill still on the counter in front of her\"",
  "  예) use: \"She wipes with a crumpled soft white paper towel under her right hand, her left hand rests empty, the left half of the counter is already clean, the right half still has the same orange soup spill\"",
  "  예) useMore: \"She has wiped the counter with the folded white paper towel under her right hand and looks satisfied, her left hand rests empty, the whole counter in front of her is spotless and empty\"",
  "- 손에 드는 물건은 사진마다 하나이고 손동작은 단순합니다(닦기, 붙이기, 들어 보이기, 펼치기). 대본의 그 줄에서 말하는 동작과 같아야 합니다.",
  "- 사람의 나이, 머리, 입은 옷은 정해져 있으니 쓰지 않습니다(\"She\"나 \"He\"로 시작). 옷이나 이불에 쓰는 상품이면 입은 옷이 아니라 앞에 놓거나 손에 든 것에 씁니다.",
  "- 몸 전체나 발, 멀리 있는 곳이 보여야 하는 동작은 쓰지 않습니다. 허리 위와 바로 앞에 놓인 것만 보입니다.",
  "- useLoop: 닦기·젓기처럼 천천히 이어지는 동작이면 true, 붙이기·입기처럼 한 번에 끝나면 false.",
  `- person: ${Object.keys(AD_PEOPLE).join(", ")} 중 하나. 상품 대상과 어긋나지 않으면 입력의 suggestedPerson을 씁니다. place: ${Object.keys(AD_PLACES).join(", ")} 중 상품을 실제로 쓰는 곳.`,
  "- cover: 썸네일. shock과 같은 자리에서 카메라를 보는 큰 표정과 분명한 손동작 하나를 씁니다.",
  "- 물건은 같은 종류의 상표 없는 평범한 것으로 씁니다. 상품의 포장, 무늬, 색을 흉내 내지 않습니다. 상품 이름, 상표, 글자, 어린이, 유명인을 쓰지 않습니다.",
  "",
  "## 고정 규칙",
  "- 가격, 할인, 금액, 반값 같은 말을 쓰지 않습니다. 입력 상품 이름과 글 제목에 없는 숫자를 쓰지 않습니다. 수량을 한글로 풀어 쓰지 않습니다(\"한 장\"은 괜찮습니다).",
  "- 직접 써 본 것처럼 말하지 않습니다. \"최저가\", \"무조건\", \"최고\", 효능 단정 같은 과장을 쓰지 않습니다. 상품에 없는 기능을 보여 주지 않습니다.",
  "- 대가성 문구와 마지막 \"다른 제품과 비교는 프로필 링크\" 안내는 영상 템플릿이 넣으므로 쓰지 않습니다. productId 숫자를 말하지 않습니다.",
].join("\n");

/** The second read: the same script, judged only on how it flows. */
const EDIT_REQUEST = [
  "아래는 검사를 통과한 초안입니다. 이제 편집자가 되어 일곱 줄을 소리 내어 이어 읽고, 짜임새만 다듬어 같은 형식으로 전체를 다시 내 주세요.",
  "- 1번에서 터진 일이 5번에서 해결됩니까? 중간에 다른 이야기로 새지 않습니까?",
  "- 앞줄에서 뒷줄로 넘어가는 말이 자연스럽습니까? 뜬금없는 줄, 같은 말을 되풀이하는 줄, 광고 문구를 붙여 놓은 듯한 줄을 고칩니다.",
  "- 각 줄에서 말하는 동작과 frames의 그림이 맞습니까? 앞 그림에 있던 것이 까닭 없이 사라지거나 생기지 않습니까?",
  "- caption만 이어 읽어도 이야기가 됩니까?",
  "이미 좋은 줄은 그대로 둡니다. 새로운 사실이나 숫자를 더하지 않습니다.",
].join("\n");

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

const Line = z.strictObject({ narration: z.string(), caption: z.string() });
/** The template lays the screen text out: line breaks (also written as " / ") from the model are dropped (not in the schema: the API takes no transforms). */
const oneLine = (s: string) => s.replace(/\s+\/\s+/g, " ").replace(/\s+/g, " ").trim();

/** Shape only; lengths and wording are checked afterwards. Named scenes keep the order fixed. */
export const LlmAdScriptSchema = z.strictObject({
  /** Planning only: makes the model settle on one story first. */
  story: z.string(),
  hook: z.string(),
  scenes: z.strictObject({ hook: Line, worse: Line, problem: Line, useStart: Line, use: Line, reveal: Line, feature: Line }),
  person: z.enum(keys(AD_PEOPLE)),
  place: z.enum(keys(AD_PLACES)),
  cover: z.string(),
  frames: z.strictObject({ shock: z.string(), worse: z.string(), oldWay: z.string(), pick: z.string(), use: z.string(), useMore: z.string(), done: z.string() }),
  useLoop: z.boolean(),
});

type LlmAdScript = z.infer<typeof LlmAdScriptSchema>;
type Product = VideoScriptInput["products"][number];

export function buildAdScriptUserMessage(input: VideoScriptInput, product: Product, { issues = [], draft }: { issues?: string[]; draft?: LlmAdScript } = {}): string {
  const short = shortName(input, product);
  const people = Object.keys(AD_PEOPLE);
  const facts = {
    kind: "ad-script",
    // Rotates by post, so the channel does not show one face only.
    suggestedPerson: people[input.post.id % people.length],
    post: { title: input.post.title, summary: input.post.summary, criteria: input.post.criteria },
    product: { productId: product.productId, name: product.name, shortName: short, sayName: sayableName(short), isRocket: product.isRocket, bestFor: product.bestFor, pros: product.pros },
  };
  return [
    "아래 JSON의 값만 근거로 광고 대본과 콘티를 써 주세요.",
    "```json",
    JSON.stringify(facts, null, 2),
    "```",
    ...(issues.length ? ["", "앞서 쓴 대본은 아래 이유로 쓸 수 없었습니다. 모두 고쳐서 처음부터 다시 써 주세요.", ...issues.map((i) => `- ${i}`)] : []),
    ...(draft ? ["", EDIT_REQUEST, "", "```", JSON.stringify(draft, null, 2), "```"] : []),
  ].join("\n");
}

function shortName(input: VideoScriptInput, product: Product): string {
  const names = spokenProductNames(input.products.map((p) => p.name), input.post.title);
  return [...names[input.products.indexOf(product)]!].slice(0, 24).join("").trim();
}

export async function generateAdScript({ llm, input, productId }: { llm: LlmClient; input: VideoScriptInput; productId: number }): Promise<{ script: VideoScript; model: string }> {
  const product = input.products.find((p) => p.productId === productId);
  if (!product) throw new VideoScriptError("광고에 쓸 상품이 이 글에 없습니다.");
  const short = shortName(input, product);
  // Checked against this one product: a number or name of another product must not slip in.
  const only = { ...input, products: [product] };
  /** The stored script, or why it cannot be used. */
  const check = (raw: LlmAdScript): VideoScript | string[] => {
    const lines: Record<string, z.infer<typeof Line>> = raw.scenes;
    const scenes = AD_SCENES.map(({ step, kind }) => ({
      kind,
      narration: oneLine(lines[step]!.narration),
      caption: oneLine(lines[step]!.caption),
      // The name on the card is ours, not the model's.
      ...(kind === "product" ? { productId, caption: short } : {}),
    }));
    try {
      const { person, place, cover, useLoop } = raw;
      const script = validateVideoScript({ hook: oneLine(raw.hook), scenes, ad: { person, place, cover, frames: AD_FRAMES.map((f) => raw.frames[f]), useLoop } }, only);
      const issues = adScriptIssues(script, { productNames: input.products.map((p) => p.name), spokenNames: { [productId]: sayableName(short) }, facts: [product.name, input.post.title] });
      return issues.length ? issues : script;
    } catch (e) {
      if (!(e instanceof VideoScriptError)) throw e;
      return e.issues;
    }
  };
  const ask = async (options: { issues?: string[]; draft?: LlmAdScript }) =>
    LlmAdScriptSchema.safeParse(await llm.complete({ system: AD_SCRIPT_SYSTEM_PROMPT, user: buildAdScriptUserMessage(input, product, options), schema: LlmAdScriptSchema }));

  let issues: string[] = [];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const raw = await ask({ issues });
    if (!raw.success) {
      issues = raw.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
      continue;
    }
    const script = check(raw.data);
    if (Array.isArray(script)) {
      issues = script;
      continue;
    }
    // One more read for the flow. The draft is already usable, so a failed edit costs nothing but the polish.
    const edited = await ask({ draft: raw.data }).catch(() => null);
    const better = edited?.success ? check(edited.data) : null;
    return { script: better && !Array.isArray(better) ? better : script, model: llm.model };
  }
  throw new VideoScriptError(issues);
}
