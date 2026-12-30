// Renders one short to MP4 plus its two thumbnails. Used by GitHub Actions (ci.ts, step 11-3b) and
// locally for checks:
//   pnpm --filter @repo/render render -- --props render.json --audio voice.wav --out video.mp4 [--images dir] [--thumbs dir]
// The props are validated with RenderPropsSchema first (fixed disclosure, ≤60s, no prices).
import { RenderPropsSchema } from "@repo/content";
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { collectAdFiles } from "./ad-files";
import { SFX, synthesize, wavFile, type SfxName } from "./sfx";

const COMPOSITION_ID = "CashPickShort";
const OG_COMPOSITION_ID = "CashPickOg";

/** Bundles the template with a private public dir holding the narration, effects and backgrounds. */
async function prepare({ propsPath, audioPath, imagesDir }: { propsPath: string; audioPath: string; imagesDir?: string }) {
  const props = RenderPropsSchema.parse(JSON.parse(readFileSync(propsPath, "utf8")));
  const publicDir = mkdtempSync(join(tmpdir(), "cashpick-render-"));
  copyFileSync(audioPath, join(publicDir, "voice.wav"));
  for (const name of Object.keys(SFX) as SfxName[]) writeFileSync(join(publicDir, `${name}.wav`), wavFile(synthesize(name)));
  const backdrops: string[] = [];
  // Step 11-3d: Coupang API product images, fetched for this run only (product-{i}.jpg).
  const productImages: string[] = [];
  if (imagesDir) {
    props.scenes.forEach((_, i) => {
      for (const [prefix, list] of [["backdrop", backdrops], ["product", productImages]] as const) {
        const file = join(imagesDir, `${prefix}-${i}.jpg`);
        if (!existsSync(file)) continue;
        copyFileSync(file, join(publicDir, `${prefix}-${i}.jpg`));
        list[i] = `${prefix}-${i}.jpg`;
      }
    });
  }
  const ad = imagesDir && props.ad ? collectAdFiles({ imagesDir, publicDir, staged: props.ad.staged, scenes: props.scenes.length }) : undefined;
  const serveUrl = await bundle({ entryPoint: fileURLToPath(new URL("./entry.ts", import.meta.url)), publicDir });
  return { serveUrl, inputProps: { ...props, audioSrc: "voice.wav", sfx: true, backdrops, productImages, adFiles: ad } };
}

export async function renderShort({
  propsPath,
  audioPath,
  outPath,
  imagesDir,
  thumbsDir,
}: {
  propsPath: string;
  audioPath: string;
  outPath: string;
  /** Optional folder with backdrop-{i}.jpg (AI mood backgrounds) and product-{i}.jpg (Coupang product images). */
  imagesDir?: string;
  /** When set, also writes cover.jpg (first frame, 1080×1920) and og.jpg (1200×630) here. */
  thumbsDir?: string;
}) {
  const { serveUrl, inputProps } = await prepare({ propsPath, audioPath, imagesDir });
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
  if (thumbsDir) {
    mkdirSync(thumbsDir, { recursive: true });
    // The cover is the video's own first frame (a finished screen with the disclosure on top).
    await renderStill({ composition, serveUrl, inputProps, frame: 0, imageFormat: "jpeg", jpegQuality: 88, output: join(thumbsDir, "cover.jpg") });
    const og = await selectComposition({ serveUrl, id: OG_COMPOSITION_ID, inputProps });
    await renderStill({ composition: og, serveUrl, inputProps, frame: 0, imageFormat: "jpeg", jpegQuality: 88, output: join(thumbsDir, "og.jpg") });
  }
  return { durationInFrames: composition.durationInFrames, fps: composition.fps, width: composition.width, height: composition.height, bytes: statSync(outPath).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { props: { type: "string" }, audio: { type: "string" }, out: { type: "string" }, images: { type: "string" }, thumbs: { type: "string" } },
  });
  if (!values.props || !values.audio || !values.out) {
    console.error("usage: render --props render.json --audio voice.wav --out video.mp4 [--images dir] [--thumbs dir]");
    process.exit(2);
  }
  const r = await renderShort({ propsPath: values.props, audioPath: values.audio, outPath: values.out, imagesDir: values.images, thumbsDir: values.thumbs });
  console.log(JSON.stringify(r));
}
