// Ad-style videos: which prepared files exist, copied into the bundle's public folder. Everything is
// optional, so a scene uses the best thing it has: clip → moving frames → a still → the still before.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface AdFiles {
  /** Per staged scene: numbered frames "ad-{i}/000.jpg" (count) and one still. */
  scenes: { frames: number; still: string }[];
  /** The last moment of the story: behind the code screen. */
  last: string;
  cover: string;
  /** Background-free product PNG per scene (missing = the photo card is used). */
  cutouts: (string | null)[];
  clip: string | null;
}

/** undefined when not even the first picture is there (the template then uses the classic look). */
export function collectAdFiles({ imagesDir, publicDir, moves }: { imagesDir: string; publicDir: string; moves: { frames: string[] }[] }): AdFiles | undefined {
  const take = (name: string): string | null => {
    if (!existsSync(join(imagesDir, name))) return null;
    copyFileSync(join(imagesDir, name), join(publicDir, name));
    return name;
  };
  const first = take("ad-shock.jpg");
  if (!first) return undefined;
  let last = first;
  const scenes = moves.map(({ frames }, i) => {
    // Without the in-between frames a scene shows the moment it ends on.
    for (const name of frames) if (name !== "cover") last = take(`ad-${name}.jpg`) ?? last;
    const still = last;
    const dir = join(imagesDir, `ad-${i}`);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{3}\.jpg$/.test(f)).sort() : [];
    if (files.length) mkdirSync(join(publicDir, `ad-${i}`), { recursive: true });
    for (const f of files) copyFileSync(join(dir, f), join(publicDir, `ad-${i}`, f));
    return { frames: files.length, still };
  });
  return {
    scenes,
    last,
    cover: take("ad-cover.jpg") ?? first,
    cutouts: scenes.map((_, i) => take(`cutout-${i}.png`)),
    clip: take("ad-clip.mp4"),
  };
}
