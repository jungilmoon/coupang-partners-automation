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

const ActionSchema = z.string().trim().min(12).max(220);

export const AdShotSchema = z.strictObject({
  /** What the person does at the start of the scene (English, for the image model). */
  start: ActionSchema,
  /** The same moment a second later; the video moves between the two. */
  end: ActionSchema,
  /** loop: goes back and forth (wiping, stirring); once: one change (a frown turning into a smile). */
  motion: z.enum(["loop", "once"]),
});
export type AdShot = z.infer<typeof AdShotSchema>;

export const AdPlanSchema = z.strictObject({
  person: z.enum(keys(AD_PEOPLE)),
  place: z.enum(keys(AD_PLACES)),
  /** The thumbnail: a big expression or gesture. */
  cover: ActionSchema,
  /** One per scene, in scene order. */
  shots: z.array(AdShotSchema).min(5).max(7),
  /** The scene that shows the use best: plan B turns this one into an AI video clip. */
  heroScene: z.number().int().min(0).max(6),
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
/** The first scene's narration: about three seconds at the 1.5x voice (8.25 characters a second). */
export const AD_HOOK_NARRATION_MAX = 26;
/** Pretending to have used the product (the guide is not a review). */
const FAKE_REVIEW = /써\s?봤|써\s?보니|사용해\s?봤|사용해\s?보니|먹어\s?봤|직접\s?(써|사용)|내돈내산|제가\s?쓰|저는\s?(이|요즘)|후기/;

const squash = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/**
 * The extra rules of an ad script, on top of validateVideoScript: a shot per scene, safe shot
 * sentences, a hook that fits three seconds, and each product called by its spoken name.
 */
export function adScriptIssues(
  script: VideoScript,
  { productNames, spokenNames }: { productNames: string[]; spokenNames: Record<number, string> },
): string[] {
  const ad = script.ad;
  if (!ad) return ["장면 지시(ad)가 없습니다"];
  const issues: string[] = [];
  const last = script.scenes.length - 1;
  if (ad.shots.length !== script.scenes.length) issues.push(`장면 지시 ${ad.shots.length}개가 장면 ${script.scenes.length}개와 다릅니다`);
  if (ad.heroScene < 1 || ad.heroScene >= last) issues.push("heroScene은 첫 장면과 마지막 장면이 아닌 장면 번호(0부터)여야 합니다");
  const actions = [["cover", ad.cover], ...ad.shots.flatMap((s, i) => [[`shots[${i}].start`, s.start], [`shots[${i}].end`, s.end]])] as [string, string][];
  for (const [where, text] of actions) {
    const issue = adActionIssue(text, productNames);
    if (issue) issues.push(`${where}: ${issue}`);
  }
  if (script.scenes[0]?.kind !== "intro") issues.push("첫 장면은 intro여야 합니다");
  if (script.scenes[last]?.kind !== "summary") issues.push("마지막 장면은 summary여야 합니다");
  if ([...script.hook].length > AD_HOOK_MAX) issues.push(`hook은 ${AD_HOOK_MAX}자 이내여야 합니다`);
  const opening = [...(script.scenes[0]?.narration ?? "").replace(/\s+/g, "")].length;
  if (opening > AD_HOOK_NARRATION_MAX) issues.push(`첫 장면 내레이션은 공백을 빼고 ${AD_HOOK_NARRATION_MAX}자 이내(3초)여야 합니다(지금 ${opening}자)`);
  for (const [i, s] of script.scenes.entries()) {
    const name = s.productId === undefined ? undefined : spokenNames[s.productId];
    if (name && !squash(s.narration).includes(squash(name))) issues.push(`장면 ${i + 1} 내레이션에 상품 이름 "${name}"이 그대로 들어가야 합니다`);
  }
  const fake = FAKE_REVIEW.exec([script.hook, ...script.scenes.flatMap((s) => [s.narration, s.caption])].join("\n"))?.[0];
  if (fake) issues.push(`써 본 것처럼 말하지 않습니다("${fake}")`);
  return issues;
}

// --- Images ---

export type AdFrameLink =
  /** The first picture: it decides the face, the clothes and the room. */
  | "first"
  /** Same person and room, a new moment (given the first picture). */
  | "same-room"
  /** Same camera and light too, only the pose changes (given the picture it moves from). */
  | "same-frame";

export interface AdFrameSpec {
  /** File name without extension: "0-a", "0-b", "cover". */
  id: string;
  action: string;
  link: AdFrameLink;
  /** The frame it is drawn from (null for the first). */
  from: string | null;
}

/** 5–7 scenes: a start frame each, the cover, and end frames for as many scenes as still fit. */
export const AD_MAX_FRAMES = 11;

/** What to draw, in order; the first frame is the reference for the whole video. */
export function adFrameSpecs(plan: AdPlan): AdFrameSpec[] {
  const last = plan.shots.length - 1;
  // Movement matters most in the hook and in the hero scene, then in scene order.
  const order = [...new Set([0, plan.heroScene, ...plan.shots.keys()])].filter((i) => i <= last);
  const moves = new Set(order.slice(0, Math.max(0, AD_MAX_FRAMES - plan.shots.length - 1)));
  // A closing scene that stays on one picture shows its ending (the satisfied face).
  const starts: AdFrameSpec[] = plan.shots.map((s, i) => ({ id: `${i}-a`, action: i === last && !moves.has(i) ? s.end : s.start, link: i === 0 ? "first" : "same-room", from: i === 0 ? null : "0-a" }));
  const cover: AdFrameSpec = { id: "cover", action: plan.cover, link: "same-room", from: "0-a" };
  const ends = [...moves].map((i): AdFrameSpec => ({ id: `${i}-b`, action: plan.shots[i]!.end, link: "same-frame", from: `${i}-a` }));
  return [...starts, cover, ...ends];
}

export const AD_IMAGE_RULES =
  "Exactly one person, natural hands with five fingers. Every object is plain, generic and unbranded. No text, no letters, no logos, no packaging print, no watermark.";

const LINKS: Record<AdFrameLink, string> = {
  first: "Vertical photo, candid lifestyle advertisement, photorealistic, soft natural light, waist-up framing with the face in the upper middle and some empty space above the head.",
  "same-room":
    "Keep the same person, face, hair, clothes and room as in the reference photo. The room is clean and tidy: spills or objects from the reference are gone unless the action names them. The expression follows the action, not the reference. A new moment in the same vertical lifestyle advertisement, photorealistic, soft natural light, waist-up framing with some empty space above the head.",
  "same-frame": "Keep the same person, face, hair, clothes, room, camera angle, framing and lighting exactly the same as in the reference photo. Only the pose, hands and expression change.",
};

/** The full prompt. Person and place are fixed sentences; the action has passed adActionIssue. */
export function adFramePrompt(plan: Pick<AdPlan, "person" | "place">, spec: Pick<AdFrameSpec, "action" | "link">): string {
  return [LINKS[spec.link], `The person is ${AD_PEOPLE[plan.person]}, in ${AD_PLACES[plan.place]}.`, `Action: ${spec.action.replace(/[.\s]*$/, "")}.`, AD_IMAGE_RULES].join(" ");
}

/** Motion prompt for the plan B clip, which starts from the hero scene's first frame. */
export function adClipPrompt(plan: AdPlan): string {
  const shot = plan.shots[plan.heroScene]!;
  return [
    `Realistic live-action video of one continuous shot. The person starts here: ${shot.start.replace(/[.\s]*$/, "")}. Then: ${shot.end.replace(/[.\s]*$/, "")}.`,
    "Natural hand and body movement, steady camera, same person, same room, same light.",
    AD_IMAGE_RULES,
  ].join(" ");
}

/** Pictures are reused on a re-render as long as the shot list has not changed. */
export const adPlanHash = (plan: AdPlan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);

export const AdAssetsSchema = z.strictObject({
  planHash: z.string().regex(/^[0-9a-f]{16}$/),
  /** Frame ids that exist in R2 (videos/{code}/ad-{id}.jpg). */
  frames: z.array(z.string().regex(/^(\d-[ab]|cover)$/)).max(AD_MAX_FRAMES),
  /** Scene index of the plan B clip in R2 (videos/{code}/ad-clip.mp4), or null. */
  clipScene: z.number().int().min(0).max(6).nullable(),
  /** The paid clip request already sent: its id, or CLIP_UNCONFIRMED while the answer is unknown.
   *  A later render resumes it and never pays for a second one by itself. */
  clipRequest: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).nullable().optional(),
});
export const CLIP_UNCONFIRMED = "unconfirmed";
export type AdAssets = z.infer<typeof AdAssetsSchema>;
