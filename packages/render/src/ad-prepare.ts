// Runs python/motion.py (OpenCV): product cut-outs and the in-between frames of each scene. The files
// stay in the run's temp folder. AD_PYTHON points at the interpreter that has OpenCV.
import { RenderPropsSchema } from "@repo/content";
import { COVER_MS } from "@repo/content/browser";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { msToFrames, sceneWindows } from "./timing";

const SCRIPT = fileURLToPath(new URL("../python/motion.py", import.meta.url));

export async function prepareAd({ imagesDir, propsPath }: { imagesDir: string; propsPath: string }): Promise<void> {
  const python = process.env.AD_PYTHON;
  if (!python) throw new Error("AD_PYTHON is not set");
  const props = RenderPropsSchema.parse(JSON.parse(readFileSync(propsPath, "utf8")));
  if (!props.ad) return;
  const plan = sceneWindows(props.scenes, props.voiceMs, props.fps).map((w, i) => ({
    frames: w.durationInFrames,
    pictures: props.ad!.moves[i]?.frames ?? [],
    loop: props.ad!.moves[i]?.loop ?? false,
    from: w.from,
    // The first scene moves on from the cover picture once the cover has gone.
    delay: i === 0 ? msToFrames(COVER_MS, props.fps) - 4 : 3,
    skip: props.ad!.clipScene === i,
  }));
  const { stdout } = await promisify(execFile)(python, ["-I", SCRIPT, imagesDir, JSON.stringify(plan)], { timeout: 6 * 60_000, maxBuffer: 1024 * 1024 });
  if (stdout.trim()) console.log(stdout.trim());
}
