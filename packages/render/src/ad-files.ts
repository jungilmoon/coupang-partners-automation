// Ad-style videos: which prepared files exist, copied into the bundle's public folder. Each scene
// uses the best thing it has: the plan B clip → footage, a photo or a drawn scene → the product on a plain background.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** One frame of a scene, and whether it is drawn (the label must say so). */
export interface AdStill {
  src: string;
  drawn: boolean;
}

/** Next to still-{i}.jpg: it is a real photo, not a drawn one. */
export const photoMark = (i: number) => `still-${i}.photo`;

export interface AdFiles {
  /** Per staged scene: numbered frames "ad-{i}/000.jpg" (0 = none: the product is shown); drawn = an AI picture. */
  scenes: { frames: number; drawn: boolean }[];
  /** A picture of the clean place at the end, behind the code screen; null = plain background. */
  last: AdStill | null;
  /** The opening's picture, for the thumbnail; null = plain background. */
  cover: AdStill | null;
  /** Background-free product PNG per scene of the script (missing = the photo card is used). */
  cutouts: (string | null)[];
  /** Plan B: the AI clip. */
  clip: string | null;
  /** Up to three other products of the same guide, for the last screen: all cut out (PNG), or all as photo cards (JPG). */
  others: string[];
}

/** Always a set of files, even with no picture at all: every scene then shows the product, never the old look. */
export function collectAdFiles({ imagesDir, publicDir, staged, scenes }: { imagesDir: string; publicDir: string; staged: number; scenes: number }): AdFiles {
  const take = (name: string, as = name): string | null => {
    if (!existsSync(join(imagesDir, name))) return null;
    copyFileSync(join(imagesDir, name), join(publicDir, as));
    return as;
  };
  const frames = Array.from({ length: staged }, (_, i) => {
    const dir = join(imagesDir, `ad-${i}`);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{3}\.jpg$/.test(f)).sort() : [];
    if (files.length) mkdirSync(join(publicDir, `ad-${i}`), { recursive: true });
    for (const f of files) copyFileSync(join(dir, f), join(publicDir, `ad-${i}`, f));
    return files;
  });
  const clip = take("ad-clip.mp4");
  /** A frame of scene i, `share` of the way through it. */
  const drawn = (i: number) => existsSync(join(imagesDir, `still-${i}.jpg`)) && !existsSync(join(imagesDir, photoMark(i)));
  const still = (i: number, share: number, as: string): AdStill | null => {
    const files = frames[i] ?? [];
    const src = files.length ? take(join(`ad-${i}`, files[Math.floor((files.length - 1) * share)]!), as) : null;
    return src ? { src, drawn: drawn(i) } : null;
  };
  const otherFiles = [0, 1, 2].map((i) => ({ cut: `other-${i}.png`, photo: `other-photo-${i}.jpg` }));
  const has = (name: string) => existsSync(join(imagesDir, name));
  // One photo that could not be cut out turns the whole row into cards: a mix looks like a mistake.
  const cards = otherFiles.some((o) => has(o.photo) && !has(o.cut));
  return {
    scenes: frames.map((f, i) => ({ frames: f.length, drawn: f.length > 0 && drawn(i) })),
    // Never the mess of the opening: only the reveal's clean place, or the end of the use.
    last: still(staged - 1, 0.6, "ad-last.jpg") ?? still(staged - 2, 1, "ad-last.jpg"),
    cover: still(0, 0.3, "ad-cover.jpg") ?? still(1, 0.3, "ad-cover.jpg"),
    cutouts: Array.from({ length: scenes }, (_, i) => take(`cutout-${i}.png`)),
    clip,
    others: otherFiles.flatMap((o) => (cards ? take(o.photo) ?? take(o.cut) : take(o.cut)) ?? []),
  };
}
