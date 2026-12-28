// Ad-style videos: which prepared files exist, copied into the bundle's public folder. Everything is
// optional, so a scene uses the best thing it has: clip → moving frames → a still → the first still.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface AdFiles {
  /** Per scene: numbered frames "ad-{i}/000.jpg" (count) and/or one still. */
  scenes: { frames: number; still: string }[];
  cover: string;
  /** Background-free product PNG per scene (missing = the photo card is used). */
  cutouts: (string | null)[];
  clip: string | null;
}

/** undefined when not even the first picture is there (the template then uses the classic look). */
export function collectAdFiles({ imagesDir, publicDir, sceneCount }: { imagesDir: string; publicDir: string; sceneCount: number }): AdFiles | undefined {
  const take = (name: string): string | null => {
    if (!existsSync(join(imagesDir, name))) return null;
    copyFileSync(join(imagesDir, name), join(publicDir, name));
    return name;
  };
  const first = take("ad-0-a.jpg");
  if (!first) return undefined;
  const scenes = Array.from({ length: sceneCount }, (_, i) => {
    const still = take(`ad-${i}-a.jpg`) ?? first;
    const dir = join(imagesDir, `ad-${i}`);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{3}\.jpg$/.test(f)).sort() : [];
    if (files.length) mkdirSync(join(publicDir, `ad-${i}`), { recursive: true });
    for (const f of files) copyFileSync(join(dir, f), join(publicDir, `ad-${i}`, f));
    return { frames: files.length, still };
  });
  return {
    scenes,
    cover: take("ad-cover.jpg") ?? first,
    cutouts: scenes.map((_, i) => take(`cutout-${i}.png`)),
    clip: take("ad-clip.mp4"),
  };
}
