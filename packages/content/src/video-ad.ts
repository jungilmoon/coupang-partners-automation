// Ad-style videos (2026-12-29 operator decision): an AI person uses the KIND of product in a staged
// scene while the real product is shown only as its Coupang photo. This module is pure: styles, the
// shot list the script carries, the checks on it, and the image prompts built from it.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { VideoScript } from "./videos";

export { AD_SCENE_LABEL, VIDEO_STYLES, VIDEO_STYLE_LABELS, isAdStyle, isVideoStyle, type VideoStyle } from "./video-style";

// --- Cast and places: fixed descriptions, so no real person or brand can be asked for ---

export const AD_PEOPLE = {
  woman_30s: "a fictional Korean woman in her early thirties with shoulder-length dark hair, wearing a cream knit sweater",
  man_30s: "a fictional Korean man in his early thirties with short dark hair, wearing a light grey sweatshirt",
  woman_50s: "a fictional Korean woman in her fifties with short wavy hair, wearing a soft beige cardigan",
  man_50s: "a fictional Korean man in his fifties with short greying hair, wearing a navy cardigan",
} as const;

export const AD_PLACES = {
  kitchen: "a bright modern Korean apartment kitchen with a white countertop",
  living_room: "a cosy Korean apartment living room with a light sofa and a wooden table",
  bedroom: "a calm bedroom with white bedding and a wooden side table",
  bathroom: "a clean bright bathroom with white tiles and a sink",
  laundry_room: "a tidy laundry corner with a washing machine and a shelf",
  entrance: "a neat apartment entrance with a shoe cabinet",
  window: "a room beside a large window in winter daylight",
  desk: "a tidy home desk with a laptop and a small lamp",
  car: "the front seats of a clean parked car in daylight",
  outdoors: "a quiet park path in soft daylight",
} as const;

export type AdPerson = keyof typeof AD_PEOPLE;
export type AdPlace = keyof typeof AD_PLACES;

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** The moments the person goes through, in one place and one camera position: each is drawn from the one before. */
export const AD_FRAMES = ["shock", "worse", "oldWay", "pick", "use", "useMore", "done"] as const;
export type AdFrameName = (typeof AD_FRAMES)[number];

/**
 * One product per video, one story, always in this order (2026-12-29 operator decision). The code
 * screen ("프로필 링크") follows from the template. `frames` are the pictures a scene moves through:
 * a scene starts on the picture the last one ended on, so the story runs without a cut.
 */
export const AD_SCENES: readonly { step: string; kind: VideoScript["scenes"][number]["kind"]; frames: readonly (AdFrameName | "cover")[] }[] = [
  { step: "hook", kind: "intro", frames: ["cover", "shock"] },
  { step: "worse", kind: "compare", frames: ["shock", "worse"] },
  { step: "problem", kind: "compare", frames: ["worse", "oldWay"] },
  { step: "useStart", kind: "compare", frames: ["oldWay", "pick"] },
  { step: "use", kind: "compare", frames: ["pick", "use", "useMore"] },
  { step: "reveal", kind: "product", frames: ["useMore", "done"] },
  { step: "feature", kind: "summary", frames: [] },
];
/** The scene plan B turns into a clip. */
export const AD_HERO_SCENE = 4;
/** How long the use should stay on screen: a short line is followed by a longer pause. */
export const AD_USE_MS = 2_000;

const ActionSchema = z.string().trim().min(12).max(300);

export const AdPlanSchema = z.strictObject({
  person: z.enum(keys(AD_PEOPLE)),
  place: z.enum(keys(AD_PLACES)),
  /** The thumbnail: a big expression or gesture. */
  cover: ActionSchema,
  /** What each moment looks like (English, for the image model), in the order of AD_FRAMES. */
  frames: z.array(ActionSchema).length(AD_FRAMES.length),
  /** The use takes a while (wiping, stirring) instead of being one quick change. */
  useLoop: z.boolean(),
});
export type AdPlan = z.infer<typeof AdPlanSchema>;

// --- Checks ---

/** Words that would put a brand, text, a child, a real person or unsafe content in the picture. */
const BANNED_ACTION =
  /\b(brand\w*|logos?|labels?|text|letters?|words?|captions?|signs?|watermarks?|price\w*|celebrit\w*|famous|actors?|actress\w*|idols?|child\w*|kids?|bab(?:y|ies)|toddlers?|teen\w*|boys?|girls?|students?|nude|naked|topless|shirtless|underwear|lingerie|bikini|sexy|blood\w*|wound\w*|injur\w*|weapons?|guns?|cigarettes?|smoking|alcohol|beer|wine|soju|pills?|medicines?|doctors?|nurses?|hospital)\b/i;

const latinTokens = (names: string[]) => new Set(names.flatMap((n) => n.toLowerCase().match(/[a-z]{3,}/g) ?? []));

/** Why an action sentence cannot be sent to the image model, or null. */
export function adActionIssue(action: string, productNames: string[]): string | null {
  if (!/^[A-Za-z][A-Za-z ,.'-]*$/.test(action)) return "영어 문장만 쓸 수 있습니다(숫자·한글·기호 금지)";
  const banned = BANNED_ACTION.exec(action)?.[0];
  if (banned) return `쓸 수 없는 낱말 "${banned}"`;
  const names = latinTokens(productNames);
  const hit = (action.toLowerCase().match(/[a-z]{3,}/g) ?? []).find((t) => names.has(t));
  return hit ? `상품 이름의 낱말 "${hit}"` : null;
}

export const AD_HOOK_MAX = 22;
/** The big two-line text of a scene, and the whole narration (non-space; about 20 seconds with the pauses and the closing line). */
export const AD_CAPTION_MAX = 18;
export const AD_NARRATION_MAX = 150;
/** The first scene's narration: about three seconds at the 1.5x voice (8.25 characters a second). */
export const AD_HOOK_NARRATION_MAX = 26;
/** Pretending to have used the product (the guide is not a review). */
const FAKE_REVIEW =
  /써\s?(봤|보니|보고|본|봐서)|사용해\s?(봤|보니|보고|본|봐서)|먹어\s?(봤|보니|보고|본)|직접\s?(써|사용)|내돈내산|(쓰고|사용하고)\s?있(어요|습니다|는데|답니다)(?!\?)|(쓰는|사용하는|사용)\s?중(?!이(라면|신|세|면))|(?<![가-힣])(저도|저는|제가|제)(?=\s)|(우리|저희)\s?집[은엔도]|인생\s?템|정착|재구매|후기|별점|평점/;
/** Price talk without an amount: just as untrue once the price moves. */
const PRICE_TALK = /반값|반의\s?반|할인|특가|세일|최저가|저렴|가성비|싸(다|요|게|고|서)(?![가-힣])|(절반|착한)\s?가격|한\s?[잔끼개장]\s?값/;
/** Quantities in words cannot be compared with the product name. */
const WORD_QUANTITY =
  /(?<![가-힣])(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열[가-힣]{0,2}|스물?[가-힣]?|서른|마흔|쉰|몇|수[십백천]|[일이삼사오육칠팔구]?[십백천][일이삼사오육칠팔구십백]*)\s?(?:배(?![송치])|매|장(?![면치소])|롤|개|겹|팩|종|켤레|미터|리터|그램|달|년)/;

const UNIT_WORDS: [RegExp, string][] = [[/^(밀리리터|ml)/i, "ml"], [/^(리터|l)/i, "l"], [/^(센티|cm)/i, "cm"], [/^(밀리미터|mm)/i, "mm"], [/^(킬로|kg)/i, "kg"], [/^(미터|m)/i, "m"], [/^(그램|g)/i, "g"]];
/** "250매 × 12롤" → ["250매", "12롤"]: each number with (the start of) its unit; a bare number has none. */
const measures = (text: string) =>
  [...text.matchAll(/(\d[\d,.]*)\s*([가-힣A-Za-z%]*)/g)].map((m) => {
    const unit = UNIT_WORDS.find(([re]) => re.test(m[2]!))?.[1] ?? (m[2]!.startsWith("개월") ? "개월" : m[2]!.slice(0, 1).toLowerCase());
    return { text: m[0].trim(), number: m[1]!.replace(/,/g, "").replace(/\.$/, ""), unit };
  });

const squash = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/**
 * The extra rules of an ad script, on top of validateVideoScript: the fixed scene order, safe shot
 * sentences, a hook that fits three seconds, short screen text and the product called by its name.
 */
export function adScriptIssues(
  script: VideoScript,
  {
    productNames,
    spokenNames,
    facts,
  }: {
    productNames: string[];
    spokenNames: Record<number, string>;
    /** Where a number may come from: the advertised product's name and the guide's title. */
    facts: string[];
  },
): string[] {
  const ad = script.ad;
  if (!ad) return ["장면 지시(ad)가 없습니다"];
  const issues: string[] = [];
  if (script.scenes.map((s) => s.kind).join() !== AD_SCENES.map((s) => s.kind).join()) issues.push("장면은 후킹 → 문제 2개 → 사용 2개 → 상품 공개 → 특징 순서여야 합니다");
  const actions = [["cover", ad.cover], ...ad.frames.map((f, i) => [`frames.${AD_FRAMES[i]}`, f])] as [string, string][];
  for (const [where, text] of actions) {
    const issue = adActionIssue(text, productNames);
    if (issue) issues.push(`${where}: ${issue}`);
  }
  if ([...script.hook].length > AD_HOOK_MAX) issues.push(`hook은 ${AD_HOOK_MAX}자 이내여야 합니다`);
  const opening = [...(script.scenes[0]?.narration ?? "").replace(/\s+/g, "")].length;
  if (opening > AD_HOOK_NARRATION_MAX) issues.push(`첫 장면 내레이션은 공백을 빼고 ${AD_HOOK_NARRATION_MAX}자 이내(3초)여야 합니다(지금 ${opening}자)`);
  const spoken = [...script.scenes.map((s) => s.narration).join("").replace(/\s+/g, "")].length;
  if (spoken > AD_NARRATION_MAX) issues.push(`전체 내레이션은 공백을 빼고 ${AD_NARRATION_MAX}자 이내여야 합니다(지금 ${spoken}자)`);
  for (const [i, s] of script.scenes.entries()) {
    if (s.kind !== "product" && [...s.caption].length > AD_CAPTION_MAX) issues.push(`장면 ${i + 1} caption은 ${AD_CAPTION_MAX}자 이내여야 합니다`);
    const name = s.productId === undefined ? undefined : spokenNames[s.productId];
    if (name && !squash(s.narration).includes(squash(name))) issues.push(`장면 ${i + 1} 내레이션에 상품 이름 "${name}"이 그대로 들어가야 합니다`);
  }
  // The name is the answer to the story: it must not come before the reveal.
  for (const [i, s] of script.scenes.slice(0, -2).entries()) {
    const early = Object.values(spokenNames).find((n) => squash(s.narration + s.caption).includes(squash(n)));
    if (early) issues.push(`장면 ${i + 1}에서 상품 이름 "${early}"을 미리 말하지 않습니다`);
  }
  const fake = FAKE_REVIEW.exec([script.hook, ...script.scenes.flatMap((s) => [s.narration, s.caption])].join("\n"))?.[0];
  if (fake) issues.push(`써 본 것처럼 말하지 않습니다("${fake}")`);
  // The product's own caption is its stored name; everything else is the model's text.
  const written = [script.hook, ...script.scenes.flatMap((s) => (s.kind === "product" ? [s.narration] : [s.narration, s.caption]))].join("\n");
  const price = PRICE_TALK.exec(written)?.[0];
  if (price) issues.push(`가격이 싸다는 말을 쓰지 않습니다("${price}")`);
  const words = WORD_QUANTITY.exec(written)?.[0];
  if (words) issues.push(`수량과 배수를 한글로 쓰지 않습니다("${words}")`);
  const known = new Set(measures(facts.join("\n")).map((m) => m.number + m.unit));
  for (const m of measures(written)) {
    if (m.unit && !known.has(m.number + m.unit)) issues.push(`"${m.text}"은 상품 이름에 없습니다. 숫자와 단위를 상품 이름 그대로 씁니다`);
  }
  return issues;
}

// --- Images ---

export interface AdFrameSpec {
  /** File name without extension: a name of AD_FRAMES, or "cover". */
  id: AdFrameName | "cover";
  action: string;
  /** Pictures it is drawn from: the first one (person and room), then the moment just before. */
  from: AdFrameName[];
}

/** Every moment and the cover. */
export const AD_MAX_FRAMES = AD_FRAMES.length + 1;

/** What to draw, in order; the first picture is the reference for the whole video. */
export function adFrameSpecs(plan: AdPlan): AdFrameSpec[] {
  const first = AD_FRAMES[0];
  const moments = AD_FRAMES.map((id, i): AdFrameSpec => ({ id, action: plan.frames[i]!, from: i === 0 ? [] : i === 1 ? [first] : [first, AD_FRAMES[i - 1]!] }));
  return [...moments, { id: "cover", action: plan.cover, from: [first] }];
}

export const AD_IMAGE_RULES =
  "Exactly one person with two natural hands of five fingers. At most one object is held, in one piece, never a copy in each hand. Every object is plain, generic and unbranded. No text, no letters, no logos, no packaging print, no watermark. One single photo filling the frame, never a collage or a split screen.";

/** Only when the action has such a thing in it: a rule that names a paper towel puts one in the picture. */
const SOFT = /\b(towels?|tissues?|cloths?|wet wipes?|paper sheets?|sheets? of paper)\b/i;
const SOFT_RULE = "The paper or cloth is thin and soft, slightly wrinkled and drooping, never flat or stiff like office paper or card.";

const SAME = "the same person, face, hair, clothes, room, camera angle, framing and lighting";
const LINKS = [
  "Vertical photo, candid lifestyle advertisement, photorealistic, soft natural light, waist-up framing with the face in the upper middle, both hands and the surface in front of the person visible, and some empty space above the head.",
  `The next moment of the same photo series, about a second later. Keep ${SAME} exactly as in the reference photo. Things on the surface keep their place, colour and size unless the action changes them. Only the pose, the hands, the expression and what the action names change.`,
  `The next moment of the same photo series, about a second later. Image 1 shows the person, clothes and room; image 2 is the moment just before. Keep ${SAME} exactly. Things on the surface keep the place, colour and size they have in image 2 unless the action changes them. Things held in image 2 are gone unless the action names them. The pose, the hands and the expression follow the action.`,
] as const;

/** A close-up of the first picture's face goes last: at full size the face is too small to stay the same person. */
const FACE =
  "The last image is a close-up of this person's face: keep exactly these features, the same eyes, eyebrows, nose, mouth shape, jaw, skin and hairline, so it is clearly the same individual. Take only the features from it, not the expression.";

/**
 * The full prompt. Person and place are fixed sentences; the action has passed adActionIssue.
 * `references`: how many moments are sent along; `face`: a close-up of the face follows them.
 */
export function adFramePrompt(plan: Pick<AdPlan, "person" | "place">, action: string, references: number, face = false): string {
  return [LINKS[Math.min(references, 2)], ...(face ? [FACE] : []), `The person is ${AD_PEOPLE[plan.person]}, in ${AD_PLACES[plan.place]}.`, `Action: ${action.replace(/[.\s]*$/, "")}.`, ...(SOFT.test(action) ? [SOFT_RULE] : []), AD_IMAGE_RULES].join(" ");
}

/** The picture the plan B clip starts from, best first. */
export const AD_CLIP_STARTS: readonly AdFrameName[] = ["pick", "use", "shock"];

/** Motion prompt for the plan B clip, which starts from the picture before the use. */
export function adClipPrompt(plan: AdPlan): string {
  const at = (name: AdFrameName) => plan.frames[AD_FRAMES.indexOf(name)]!.replace(/[.\s]*$/, "");
  return [
    `Realistic live-action video of one continuous shot. The person starts here: ${at("pick")}. Then: ${at("use")}. At the end: ${at("useMore")}.`,
    "Natural hand and body movement, steady camera, same person, same room, same light.",
    AD_IMAGE_RULES,
  ].join(" ");
}

/** Pictures are reused on a re-render as long as the shot list has not changed. */
export const adPlanHash = (plan: AdPlan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);

export const AdAssetsSchema = z.strictObject({
  planHash: z.string().regex(/^[0-9a-f]{16}$/),
  /** Frame ids that exist in R2 (videos/{code}/ad-{id}.jpg). */
  frames: z.array(z.enum([...AD_FRAMES, "cover"])).max(AD_MAX_FRAMES),
  /** Scene index of the plan B clip in R2 (videos/{code}/ad-clip.mp4), or null. */
  clipScene: z.number().int().min(0).max(6).nullable(),
  /** The paid clip request already sent: its id, or CLIP_UNCONFIRMED while the answer is unknown.
   *  A later render resumes it and never pays for a second one by itself. */
  clipRequest: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).nullable().optional(),
});
export const CLIP_UNCONFIRMED = "unconfirmed";
export type AdAssets = z.infer<typeof AdAssetsSchema>;
