// Step 11-3: a graphic per scene, picked from the scene's own words (product photos are not used
// until Coupang confirms they may appear in videos). Names match lucide icons in @repo/render.
import type { VideoScene } from "./videos";

export const SCENE_ICONS = [
  "search",
  "list-checks",
  "shopping-bag",
  "hand",
  "droplets",
  "palette",
  "cooking-pot",
  "coffee",
  "layers",
  "package",
  "truck",
  "boxes",
  "gauge",
  "sparkles",
  "volume",
  "home",
  "ruler",
  "heart",
] as const;
export type SceneIcon = (typeof SCENE_ICONS)[number];

/** What the product is: checked against the product's spoken name, then the post topic. */
const PRODUCT_RULES: [RegExp, SceneIcon][] = [
  [/장갑|글러브/, "hand"],
  [/가습기|로션|크림|세럼|샴푸|바디워시|물병|텀블러/, "droplets"],
  [/습자지|종이|색종이|물감|크레파스|색연필/, "palette"],
  [/냄비|프라이팬|팬|에어프라이어|조리|도마|칼/, "cooking-pot"],
  [/포트|커피|티백|머그/, "coffee"],
];

/** What the comparison point is about. */
const POINT_RULES: [RegExp, SceneIcon][] = [
  [/두께|질감|도톰/, "layers"],
  [/포장|케이스|박스형/, "package"],
  [/배송|로켓|수령/, "truck"],
  [/색|컬러/, "palette"],
  [/수량|개수|구성|대용량|쟁여/, "boxes"],
  [/용량|물통|사용량/, "gauge"],
  [/세척|청소|관리|위생/, "sparkles"],
  [/소음|소리/, "volume"],
  [/공간|방|거실|사무실|책상/, "home"],
  [/크기|사이즈|규격/, "ruler"],
  [/성분|피부|자극/, "heart"],
];

const first = (rules: [RegExp, SceneIcon][], text: string) => rules.find(([re]) => re.test(text))?.[1];

/**
 * Product scenes: what the product is (name), else its feature (name, then narration), else the
 * post topic. Features keep same-kind products apart (a gloves video is not five hands).
 */
export function pickSceneIcon(kind: VideoScene["kind"], text: string, topic: string, narration = ""): SceneIcon {
  if (kind === "intro") return "search";
  if (kind === "summary") return "list-checks";
  if (kind === "compare") return first(POINT_RULES, text) ?? "sparkles";
  const own = first(PRODUCT_RULES, text) ?? first(POINT_RULES, text) ?? first(POINT_RULES, narration);
  if (own) return own;
  // Fall back to the post topic only when it names one kind of product.
  const topicIcons = new Set(PRODUCT_RULES.filter(([re]) => re.test(topic)).map(([, icon]) => icon));
  return topicIcons.size === 1 ? [...topicIcons][0]! : "shopping-bag";
}
