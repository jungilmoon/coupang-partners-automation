// Ad-style videos (2026-12-29 operator decision; without people since 2026-12-31): the situation is told
// with licensed footage or drawn pictures of things, the real product only as its Coupang photo. This
// module is pure: the scene order, what each scene looks for, the checks on it and the clip prompt.
import { createHash } from "node:crypto";
import { z } from "zod";
import { AdShotSchema, FootageCreditSchema, FootageSchema, hasName, isPixabayPhotoPageUrl } from "./video-footage";
import type { VideoScript } from "./videos";

export { AD_SCENE_LABEL, STOCK_SCENE_LABEL, VIDEO_STYLES, VIDEO_STYLE_LABELS, isAdStyle, isVideoStyle, type VideoStyle } from "./video-style";

/**
 * One product per video, one story, always in this order (2026-12-29 operator decision). The code
 * screen ("프로필 링크") follows from the template. Every scene but the last one has footage behind it;
 * the reveal's (a clean place) also stays behind the last screen.
 */
export const AD_SCENES: readonly { step: AdStep; kind: VideoScript["scenes"][number]["kind"] }[] = [
  { step: "hook", kind: "intro" },
  { step: "worse", kind: "compare" },
  { step: "problem", kind: "compare" },
  { step: "useStart", kind: "compare" },
  { step: "use", kind: "compare" },
  { step: "reveal", kind: "product" },
  { step: "feature", kind: "summary" },
];
export const AD_SHOT_STEPS = ["hook", "worse", "problem", "useStart", "use", "reveal"] as const;
export type AdStep = (typeof AD_SHOT_STEPS)[number] | "feature";
export const AD_SHOTS = AD_SHOT_STEPS.length;
/** The scene plan B turns into a clip. */
export const AD_HERO_SCENE = 4;
/** How long the use should stay on screen: a short line is followed by a longer pause. */
export const AD_USE_MS = 2_000;

/**
 * Not strict on purpose: scripts of the AI-picture days (person, place, frames) still open, but they
 * have no shots, so a new script is needed before they can be made with footage.
 */
export const AdPlanSchema = z.object({
  /** In the order of AD_SHOT_STEPS. */
  shots: z.array(AdShotSchema).length(AD_SHOTS).optional(),
  /** Plan B: what happens in the one AI clip (English). */
  clipAction: z.string().trim().min(12).max(300).optional(),
});
export type AdPlan = z.infer<typeof AdPlanSchema>;

// --- Checks ---

/** Words that would put a brand, text, a child, a real person or unsafe content in the picture. */
const BANNED_ACTION =
  /\b(brand\w*|logos?|labels?|text|letters?|words?|captions?|signs?|watermarks?|price\w*|celebrit\w*|famous|actors?|actress\w*|idols?|child\w*|kids?|bab(?:y|ies)|toddlers?|teen\w*|boys?|girls?|students?|nude|naked|topless|shirtless|underwear|lingerie|bikini|sexy|blood\w*|wound\w*|injur\w*|weapons?|guns?|cigarettes?|smoking|alcohol|beer|wine|soju|(?<!\b(?:fabric|sweater|lint|fuzz|knit|wool) )pills?|medicines?|doctors?|nurses?|hospital)\b/i;

/** Drawn red soup or stains look like blood. */
const RED_LIQUID = /\b(red|crimson|scarlet)\b(?=.*\b(soup|sauce|liquid|spill\w*|stain\w*|splatter\w*|splash\w*|drip\w*|drops?|droplets?|puddle|broth|stew|kimchi|ketchup)\b)/i;

/** Everyday words that also stand in product names: they name a kind of thing, not a brand. */
const COMMON_NAME_WORDS = new Set("usb suv hdmi led type lint car auto window windshield cover mat pad towel tissue paper kitchen bath bathroom sponge brush roller tape remover trimmer hook holder stand rack box case bag bottle cup mug pan pot lid cable charger earphone earphones headphones speaker lamp light mini slim soft clean cleaner black white silver gray grey blue green".split(" "));
const latinTokens = (names: string[]) => new Set(names.flatMap((n) => (n.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !COMMON_NAME_WORDS.has(w))));

/** Why an English search or action cannot be used, or null. */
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
 * words, a hook that fits three seconds, short screen text and the product called by its name.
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
  if (!ad.shots) issues.push("장면별 자료 영상 검색어(shots)가 없습니다");
  const english = [
    ...(ad.shots ?? []).flatMap((s, i) => [...s.queries.map((q) => [`shots.${AD_SHOT_STEPS[i]}.queries`, q]), ...s.show.map((x) => [`shots.${AD_SHOT_STEPS[i]}.show`, x.replace(/\//g, " ")]), [`shots.${AD_SHOT_STEPS[i]}.picture`, s.picture]]),
    ...(ad.clipAction ? [["clipAction", ad.clipAction]] : []),
  ] as [string, string][];
  for (const [where, text] of english) {
    const issue = adActionIssue(text, productNames);
    if (issue) issues.push(`${where}: ${issue}`);
    else if (where.endsWith("picture") && hasName(text)) issues.push(`${where}: 상표나 이름을 쓰지 않습니다(문장 첫 글자만 대문자)`);
    else if (RED_LIQUID.test(text)) issues.push(`${where}: 빨간 액체는 피처럼 보입니다. 갈색이나 옅은 주황색으로 씁니다`);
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

// --- The plan B clip and what is kept between renders ---

const CLIP_RULES =
  "Vertical photorealistic live-action video, one continuous shot, soft natural daylight, steady camera, natural hand movement. Close on the hands and the surface; no face is in the picture. Every object is plain, generic and unbranded. No text, no letters, no logos, no packaging print, no watermark, no speech.";

/** What the video API is asked for. null when the script has no action for it. */
export const adClipPrompt = (plan: AdPlan): string | null => (plan.clipAction ? `${plan.clipAction.replace(/[.\s]*$/, "")}. ${CLIP_RULES}` : null);

/** Footage is reused on a re-render as long as the shot list has not changed. */
export const adPlanHash = (plan: AdPlan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);

const AdPhotoSchema = z.strictObject({ scene: z.number().int().min(0).max(AD_SHOTS - 1), page: z.string().refine(isPixabayPhotoPageUrl, { message: "not a Pixabay photo page" }) });

export const AdAssetsSchema = z.strictObject({
  planHash: z.string().regex(/^[0-9a-f]{16}$/),
  /** Per staged scene: the clip, or null (the product screen is shown). */
  footage: z.array(FootageSchema.nullable()).length(AD_SHOTS),
  /** Scenes with a drawn picture in R2 (videos/{code}/ad-scene-{i}.jpg), where no clip fitted. */
  pictures: z.array(z.number().int().min(0).max(AD_SHOTS - 1)).max(AD_SHOTS).optional(),
  /** Which of `pictures` are real photos (the others are drawn), and where each came from. */
  photos: z.array(AdPhotoSchema).max(AD_SHOTS).optional(),
  /** "Other pictures, please": what the last version showed. Not to be picked again, but kept where there is no other. */
  old: z.strictObject({ footage: z.array(FootageSchema.nullable()).length(AD_SHOTS), photos: z.array(AdPhotoSchema).max(AD_SHOTS) }).optional(),
  /** The run that waits for a free limit: only its own retry goes on. */
  waitId: z.string().max(64).optional(),
  /** Scene index of the plan B clip in R2 (videos/{code}/ad-clip.mp4), or null. */
  clipScene: z.number().int().min(0).max(6).nullable(),
  /** The paid clip request already sent: its id, or CLIP_UNCONFIRMED while the answer is unknown.
   *  A later render resumes it and never pays for a second one by itself. */
  clipRequest: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).nullable().optional(),
  /** Credits of the clips in the finished MP4, set when a render completes (/v shows these, not the plan for the next render). */
  credits: z.array(FootageCreditSchema).max(AD_SHOTS).optional(),
  /** Clips (`footageKey`) of the MP4 that stays public while a new script waits: they still rest. */
  shown: z.array(z.string().max(300)).max(AD_SHOTS).optional(),
});
export const CLIP_UNCONFIRMED = "unconfirmed";
export type AdAssets = z.infer<typeof AdAssetsSchema>;
