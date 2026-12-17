// Step 11-3: prompts for AI mood backgrounds (Cloudflare Workers AI, free tier). Only fixed English
// text chosen by the scene's icon: no product names, brands or claims ever reach the model, and
// every prompt asks for an empty space without people, text, logos or products. AI images set the
// mood only; the products themselves are never drawn (that could show features they lack).
import type { SceneIcon } from "./video-icons";

export const BACKDROP_RULES =
  ", photorealistic, cinematic lighting, shallow depth of field, soft bokeh, empty space in the center, no people, no hands, no text, no letters, no logos, no brand names, no products";

/** Spaces per icon; the scene index picks the shot so neighbouring scenes differ. */
const SPACES: Record<SceneIcon, string[]> = {
  search: ["a bright modern living room in the morning", "a cozy home interior with warm window light"],
  "list-checks": ["a tidy minimalist desk with a notebook, top-down view", "a calm modern home office at golden hour"],
  "shopping-bag": ["a tidy modern home interior with warm light", "a clean shelf area in a bright apartment"],
  hand: ["a clean modern kitchen counter in soft morning light", "a kitchen sink area with warm side light", "a wooden kitchen table near a window"],
  droplets: ["a calm bedroom with soft humidity haze and morning light", "a bright bathroom shelf with gentle steam", "a quiet living room by a window at dawn"],
  palette: ["a craft table with colorful paper scraps, top-down", "a bright classroom art corner", "a sunny studio desk with soft shadows"],
  "cooking-pot": ["a warm home kitchen stove area with steam", "a modern kitchen island at golden hour"],
  coffee: ["a cozy cafe-style kitchen corner in the morning", "a breakfast table with soft window light"],
  layers: ["a close-up of soft fabric layers in warm light", "a textured linen surface with gentle shadows"],
  package: ["a neat pantry shelf with plain boxes", "a tidy storage closet in soft light"],
  truck: ["a front door entrance with a plain parcel, morning light", "a calm apartment hallway with daylight"],
  boxes: ["a neatly organized storage room with plain boxes", "stacked plain cardboard boxes in a bright room"],
  gauge: ["a minimalist countertop with a clear glass of water", "a calm bedroom corner with soft lamp light"],
  sparkles: ["a sparkling clean kitchen counter with sunlight", "a fresh clean bathroom with morning light"],
  volume: ["a quiet bedroom at night with a soft lamp", "a calm reading nook with dim warm light"],
  home: ["a spacious bright living room", "a cozy small studio apartment with plants"],
  ruler: ["a clean workbench with a tape measure, top-down", "a minimalist room with clear lines and daylight"],
  heart: ["a soft bathroom vanity with gentle light", "a calm spa-like corner with towels"],
};

export function backdropPrompt(icon: SceneIcon, index: number): string {
  const options = SPACES[icon];
  return `Cinematic photo of ${options[index % options.length]}${BACKDROP_RULES}`;
}

/** Every prompt backdropPrompt can produce: hand-made render inputs must use one of these exactly. */
const KNOWN = new Set(Object.values(SPACES).flatMap((spaces) => spaces.map((s) => `Cinematic photo of ${s}${BACKDROP_RULES}`)));
export const isKnownBackdrop = (prompt: string) => KNOWN.has(prompt);
