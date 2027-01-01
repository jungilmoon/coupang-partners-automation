// Ad-style script (2026-12-29): one product, one short story. Claude writes the narration, the big
// screen text and what each scene shows in one call; the scene order is fixed here. The result
// must pass the same checks as every script (no prices, invented numbers or forbidden words) plus the
// ad rules; a rejected answer is sent back once with the reasons.
import {
  AD_CAPTION_MAX,
  AD_HOOK_MAX,
  AD_HOOK_NARRATION_MAX,
  AD_NARRATION_MAX,
  AD_SCENES,
  AD_SHOT_STEPS,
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

const ATTEMPTS = 3;

export const AD_SCRIPT_SYSTEM_PROMPT = [
  "당신은 약 20초 세로형 광고 영상의 대본을 쓰고 화면을 정하는 카피라이터입니다. 상품 하나로 짧은 이야기 한 편을 만듭니다.",
  "입력 JSON의 글 요약, 고르는 기준, 상품 이름, 추천 대상, 장점만 근거로 씁니다.",
  "",
  "## 먼저 이야기를 정합니다 (story)",
  "- 한 사람이 한 자리에서 겪는 일 하나를 한 문장으로 씁니다. 무슨 일이 터졌고, 하던 방법은 왜 불편하고, 그래서 무엇을 써서 어떻게 끝났는지입니다.",
  "- 이 상품이 바로 풀어 주는 일이어야 합니다. 처음에 터진 그 일이 마지막에 해결되어야 합니다. 중간에 다른 문제로 바꾸지 않습니다.",
  "- 화면은 실제로 찍은 무료 영상과 사진에서 찾습니다. 그런 곳에 있을 법한 흔한 생활 장면(집, 자동차, 출근길, 책상 등)으로 이야기를 정합니다.",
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
  "## 화면 (shots)",
  "hook, worse, problem, useStart, use, reveal 여섯 장면의 화면을 정합니다. 모두 영어이고 숫자가 없습니다. 그 일을 하는 어른이 나와도 됩니다. 어린이(child, kid, baby, boy, girl)는 쓰지 않습니다.",
  "- picture: 그 줄의 내용을 보여 주는 화면을 한 문장(200자 이내)으로 씁니다. 가까이에서 본 모습으로, 무엇이 어디에 어떤 상태로 있는지 재질과 색까지 구체적으로 씁니다. 화면에 큰 주인공은 하나만 둡니다. 상품은 그 종류의 평범한 물건(글자와 상표 없음)으로 씁니다.",
  "  - hook 예) \"Close view of a frying pan on a gas stove with oil splatters all over the white stove top\"",
  "  - worse 예) \"Brown soup spilled over the edge of a white kitchen counter next to a small pot\"",
  "  - problem 예) \"A wet stained grey dishcloth hanging over a kitchen sink faucet\"",
  "  - useStart 예) \"A plain white paper towel roll standing on a wooden kitchen counter with one sheet hanging loose\"",
  "  - use 예) \"A white paper towel sheet soaking up a brown spill on a wooden table\"",
  "  - reveal 예) \"A spotless empty kitchen counter in morning sunlight with a small green plant in the blurred background\"",
  "- 쏟은 국물이나 얼룩은 갈색이나 옅은 주황색으로 씁니다. 빨간 액체는 피처럼 보이므로 쓰지 않습니다.",
  "- hook과 worse는 일이 벌어진 모습, problem은 하던 방법의 물건이 지저분하거나 번거로워 보이는 모습, useStart는 그 종류의 물건이 준비된 모습, use는 그 물건이 일을 해결하고 있는 모습입니다. reveal은 일이 끝나고 깨끗해진 자리이고, 상품 사진을 올려놓으므로 앞쪽이 비어 있는 탁자나 바닥입니다. 자동차나 야외에서 쓰는 상품이면 탁자가 아니라 이야기가 벌어진 그곳의 조용하고 깨끗한 모습(눈 그친 도로, 주차된 자리)으로 씁니다.",
  "- queries: 이 장면을 실제로 찍은 영상을 무료 영상 사이트에서 찾을 검색어 3개. 낱말 1~3개로 짧게, 가장 딱 맞는 것부터 넓은 것 순서로 씁니다. 가만히 있는 물건보다 움직임이 보이는 말이 좋습니다. 예) [\"wiping table\", \"paper towel\", \"cleaning kitchen\"], [\"curtain wind\", \"window curtain\", \"cold window\"]. use의 마지막 검색어는 일이 해결된 뒤의 모습으로 씁니다(앞유리 덮개 이야기면 \"driving winter road\").",
  "- show: 화면에 꼭 보여야 하는 것 1~2개. 같은 뜻으로 볼 수 있는 흔한 낱말만 \"/\"로 이어 씁니다. 예) [\"pan/skillet/wok\"], [\"curtain/curtains\"]. 다른 물건까지 들어오는 넓은 말은 쓰지 않습니다(종이 타월 장면에 \"towel\"만 쓰면 천 수건이 나옵니다: \"paper towel/tissue/napkin\"으로 씁니다. 유선 이어폰은 \"wired earphones/earphone cable\"이고 headphones는 다른 물건입니다). reveal은 [\"table/counter/desk/floor/wood/wooden\"]처럼, 야외 이야기면 [\"road/street/driveway/parking\"]처럼 씁니다. 이 조건에 안 맞는 영상은 버립니다.",
  "- 앞뒤 장면의 장소가 어긋나지 않게 합니다(식탁에서 시작하면 끝까지 식탁이나 주방).",
  "- 상품 이름, 상표, 유명인, 술·담배·약은 쓰지 않습니다.",
  "- clipAction: use 장면을 AI 영상으로 만들 때 쓸 영어 한 문장(220자 이내, 숫자 없음). 손이 그 종류의 평범한 물건으로 무엇을 어떻게 하고 어떻게 끝나는지 씁니다. 얼굴은 나오지 않습니다. 예) \"Two hands wipe an orange soup spill off a wooden table with a plain white paper towel until the table is spotless\"",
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
  "- 각 줄에서 말하는 일과 shots의 장면이 맞습니까? picture만 차례로 봐도 이야기가 보입니까? 장소가 장면마다 바뀌지 않습니까? ",
  "- caption만 이어 읽어도 이야기가 됩니까?",
  "이미 좋은 줄은 그대로 둡니다. 새로운 사실이나 숫자를 더하지 않습니다.",
].join("\n");

const Line = z.strictObject({ narration: z.string(), caption: z.string() });
const Shot = z.strictObject({ queries: z.array(z.string()), show: z.array(z.string()), picture: z.string() });
/** The template lays the screen text out: line breaks (also written as " / ") from the model are dropped (not in the schema: the API takes no transforms). */
const oneLine = (s: string) => s.replace(/\s+\/\s+/g, " ").replace(/\s+/g, " ").trim();

/** Shape only; lengths and wording are checked afterwards. Named scenes keep the order fixed. */
export const LlmAdScriptSchema = z.strictObject({
  /** Planning only: makes the model settle on one story first. */
  story: z.string(),
  hook: z.string(),
  scenes: z.strictObject({ hook: Line, worse: Line, problem: Line, useStart: Line, use: Line, reveal: Line, feature: Line }),
  shots: z.strictObject({ hook: Shot, worse: Shot, problem: Shot, useStart: Shot, use: Shot, reveal: Shot }),
  clipAction: z.string(),
});

type LlmAdScript = z.infer<typeof LlmAdScriptSchema>;
type Product = VideoScriptInput["products"][number];

export function buildAdScriptUserMessage(input: VideoScriptInput, product: Product, { issues = [], draft }: { issues?: string[]; draft?: LlmAdScript } = {}): string {
  const short = shortName(input, product);
  const facts = {
    kind: "ad-script",
    post: { title: input.post.title, summary: input.post.summary, criteria: input.post.criteria },
    product: { productId: product.productId, name: product.name, shortName: short, sayName: sayableName(short), isRocket: product.isRocket, bestFor: product.bestFor, pros: product.pros },
  };
  return [
    "아래 JSON의 값만 근거로 광고 대본과 화면을 써 주세요.",
    "```json",
    JSON.stringify(facts, null, 2),
    "```",
    ...(issues.length ? ["", "앞서 쓴 대본은 아래 이유로 쓸 수 없었습니다. 모두 고쳐서 처음부터 다시 써 주세요.", ...issues.map((i) => `- ${i}`)] : []),
    ...(draft ? ["", EDIT_REQUEST, "", "```", JSON.stringify(draft, null, 2), "```"] : []),
  ].join("\n");
}

/** The name as shown on screen. */
export function shortName(input: VideoScriptInput, product: Product): string {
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
      const shots = AD_SHOT_STEPS.map((step) => ({ queries: raw.shots[step].queries.map(oneLine).slice(0, 3), show: raw.shots[step].show.map(oneLine).slice(0, 3), picture: oneLine(raw.shots[step].picture) }));
      const script = validateVideoScript({ hook: oneLine(raw.hook), scenes, ad: { shots, clipAction: oneLine(raw.clipAction) } }, only);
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
