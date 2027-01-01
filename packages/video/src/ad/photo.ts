// Which product an ad is built around: the one whose Coupang photo will look best with its background
// removed. Photos are read into memory for this check only and are never stored.
import { fetchCoupangImage, photoFindingFromText } from "@repo/content";
import sharp from "sharp";
import { isFinal } from "./footage";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface PhotoQuality {
  /** A plain white background and one clear outline: motion.py can cut it out. */
  clean: boolean;
  /** Higher is better; a clean photo always beats one that is not. */
  score: number;
}

/** Same thresholds as cutout() in packages/render/python/motion.py. */
const BORDER_WHITE = 245;
const BACKGROUND_WHITE = 252;

/** Photos are measured at this size: enough detail, and little memory in the small worker container. */
const MEASURE_SIDE = 800;
sharp.cache(false);
sharp.concurrency(1);

/** null when the file cannot be read as a picture. */
export async function photoQuality(file: Buffer): Promise<PhotoQuality | null> {
  let side: number;
  let img: { data: Buffer; info: { width: number; height: number } };
  try {
    const open = () => sharp(file, { limitInputPixels: 20_000_000 });
    const meta = await open().metadata();
    side = Math.min(meta.width, meta.height);
    // Transparent pixels count as white.
    img = await open()
      .resize(MEASURE_SIDE, MEASURE_SIDE, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
  const { data } = img;
  const { width: w, height: h } = img.info;
  const n = w * h;
  const min = new Uint8Array(n);
  for (let i = 0; i < n; i++) min[i] = Math.min(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!);

  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const whiteBorder = border.filter((i) => min[i]! >= BORDER_WHITE).length / border.length;

  // The background: near-white pixels connected to the edge.
  const outside = new Uint8Array(n);
  const stack = border.filter((i) => min[i]! >= BACKGROUND_WHITE);
  for (const i of stack) outside[i] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || outside[j] || min[j]! < BACKGROUND_WHITE) continue;
      outside[j] = 1;
      stack.push(j);
    }
  }
  let [x0, x1, y0, y1, area, edges] = [w, -1, h, -1, 0, 0];
  for (let i = 0; i < n; i++) {
    if (outside[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    area++;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    if (x > 0 && y > 0) edges += Math.abs(min[i]! - min[i - 1]!) + Math.abs(min[i]! - min[i - w]!);
  }
  if (area === 0) return { clean: false, score: 0 };
  const box = (x1 - x0 + 1) * (y1 - y0 + 1);
  const solid = area / box;
  const clean = whiteBorder >= 0.9 && solid >= 0.45 && area / n >= 0.05 && box / n <= 0.97;
  const score =
    (clean ? 100 : 0) +
    30 * Math.min(1, side / 800) + // large enough to fill the screen
    30 * solid + // one compact pack rather than loose pieces
    20 * Math.min(1, Math.max(x1 - x0, y1 - y0) / Math.max(w, h)) + // fills its photo
    20 * Math.min(1, edges / area / 20); // crisp print and edges
  return { clean, score };
}

const TIE = 10;

/** Products whose photo could be read, the best photo first (photos about as good keep the guide's order). */
export async function rankAdProducts(candidates: { productId: number; url: string }[], fetch: Fetch): Promise<{ productId: number; clean: boolean }[]> {
  const left: { productId: number; clean: boolean; score: number }[] = [];
  for (const { productId, url } of candidates) {
    const file = await fetchCoupangImage(url, fetch);
    if (file) left.push({ productId, ...((await photoQuality(file)) ?? { clean: false, score: 0 }) });
  }
  const out: { productId: number; clean: boolean }[] = [];
  while (left.length) {
    const best = left.reduce((b, c) => (c.score > b.score + TIE ? c : b));
    left.splice(left.indexOf(best), 1);
    out.push({ productId: best.productId, clean: best.clean });
  }
  return out;
}

/**
 * The product with the best photo; photos about as good (within TIE points) keep the guide's order.
 * null when no photo can be used at all. A photo that only shows as a card (no clean cut-out) is used
 * when nothing better exists.
 */
export async function pickAdProduct(candidates: { productId: number; url: string }[], fetch: Fetch): Promise<{ productId: number; clean: boolean } | null> {
  return (await rankAdProducts(candidates, fetch))[0] ?? null;
}

const PACK = /(\d+)\s*(개입|개|매|롤|팩|장|입|켤레|병|봉|p|ea)(?![a-z가-힣])/gi;
const packs = (text: string) => [...text.matchAll(PACK)].map((m) => ({ n: Number(m[1]), unit: m[2]!.toLowerCase().replace("개입", "개").replace("입", "개").replace("ea", "개") }));

/** The photo shows another pack size than the product's name ("6개" on a set of 3): it would mislead. */
export function quantityConflict(photoText: string, name: string): boolean {
  const named = packs(name);
  return packs(photoText).some((p) => named.some((x) => x.unit === p.unit) && !named.some((x) => x.unit === p.unit && x.n === p.n));
}

/** Offers that end, free gifts and rankings printed on a photo: the video stays up after they are over. */
const PROMOTION = /한정|사은품|증정|이벤트|행사|무료|최저가|\d\s*위|1\s*등|\bno\.?\s*1\b|베스트|\bbest\b|랭킹|별점|평점|리뷰|후기|[★☆⭐]|\d\s*\+\s*\d/i;

/**
 * Other products of the guide for the last screen. Two or more photos on white are cut out; otherwise any
 * photo is good enough for a card (2027-01-01: goods photographed in use left the screen empty), in the
 * guide's order. A photo with a price, sale or promotion text or another pack size is left out, and so is
 * one that could not be read: nobody checks these again later.
 */
export async function pickOtherProducts(
  candidates: { productId: number; name: string; url: string }[],
  { except, max = 3, fetch, readText }: { except: number | undefined; max?: number; fetch: Fetch; readText: ((photo: Buffer) => Promise<string>) | null },
): Promise<string[]> {
  if (!readText) return [];
  let usedUp = false;
  const readable = async (file: Buffer, name: string) => {
    if (usedUp) return false;
    const text = await readText(file).catch((e: unknown) => {
      usedUp = isFinal(e);
      return null;
    });
    if (text === null) return false;
    const finding = photoFindingFromText(0, text);
    return !("error" in finding || finding.price || finding.discount || PROMOTION.test(text) || quantityConflict(text, name));
  };
  const clean: string[] = [];
  const rest: { name: string; url: string }[] = [];
  const order = new Map(candidates.map((c, i) => [c.url, i]));
  for (const { productId, name, url } of candidates) {
    if (clean.length >= max) break;
    if (productId === except) continue;
    const file = await fetchCoupangImage(url, fetch);
    const quality = file && (await photoQuality(file));
    if (!file || !quality) continue;
    if (!quality.clean) rest.push({ name, url });
    else if (await readable(file, name)) clean.push(url);
  }
  if (clean.length >= 2) return clean;
  const out = [...clean];
  // Fetched again rather than kept: the worker has little memory.
  for (const { name, url } of rest) {
    if (out.length >= max) break;
    const file = await fetchCoupangImage(url, fetch);
    if (file && (await readable(file, name))) out.push(url);
  }
  return out.sort((a, b) => order.get(a)! - order.get(b)!);
}
