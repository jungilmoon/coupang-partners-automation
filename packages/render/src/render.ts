// Renders one short to MP4. Used by GitHub Actions (step 11-3b) and locally for checks:
//   pnpm --filter @repo/render render -- --props render.json --audio voice.wav --out video.mp4
// The props are validated with RenderPropsSchema first (fixed disclosure, ≤60s, no prices).
import { RenderPropsSchema } from "@repo/content";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SFX, synthesize, wavFile, type SfxName } from "./sfx";

const COMPOSITION_ID = "CashPickShort";

export async function renderShort({
  propsPath,
  audioPath,
  outPath,
  imagesDir,
}: {
  propsPath: string;
  audioPath: string;
  outPath: string;
  /** Optional folder with backdrop-0.jpg, backdrop-1.jpg … (AI mood backgrounds per scene). */
  imagesDir?: string;
}) {
  const props = RenderPropsSchema.parse(JSON.parse(readFileSync(propsPath, "utf8")));
  // The narration is served from a private public dir as /voice.wav.
  const publicDir = mkdtempSync(join(tmpdir(), "cashpick-render-"));
  copyFileSync(audioPath, join(publicDir, "voice.wav"));
  for (const name of Object.keys(SFX) as SfxName[]) writeFileSync(join(publicDir, `${name}.wav`), wavFile(synthesize(name)));
  const backdrops: string[] = [];
  if (imagesDir) {
    props.scenes.forEach((_, i) => {
      const file = join(imagesDir, `backdrop-${i}.jpg`);
      if (!existsSync(file)) return;
      copyFileSync(file, join(publicDir, `backdrop-${i}.jpg`));
      backdrops[i] = `backdrop-${i}.jpg`;
    });
  }
  const serveUrl = await bundle({ entryPoint: fileURLToPath(new URL("./entry.ts", import.meta.url)), publicDir });
  const inputProps = { ...props, audioSrc: "voice.wav", sfx: true, backdrops };
  const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps });
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    audioCodec: "aac",
    outputLocation: outPath,
    inputProps,
    // Two CPUs on GitHub's standard runner; keep memory modest.
    concurrency: 2,
  });
  return { durationInFrames: composition.durationInFrames, fps: composition.fps, width: composition.width, height: composition.height, bytes: statSync(outPath).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { props: { type: "string" }, audio: { type: "string" }, out: { type: "string" }, images: { type: "string" } } });
  if (!values.props || !values.audio || !values.out) {
    console.error("usage: render --props render.json --audio voice.wav --out video.mp4 [--images dir]");
    process.exit(2);
  }
  const r = await renderShort({ propsPath: values.props, audioPath: values.audio, outPath: values.out, imagesDir: values.images });
  console.log(JSON.stringify(r));
}
