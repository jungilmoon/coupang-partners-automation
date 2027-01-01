// Runs python/motion.py (OpenCV): product cut-outs, and the footage of each scene as upright frames.
// The files stay in the run's temp folder. AD_PYTHON points at the interpreter that has OpenCV.
import { RenderPropsSchema, type Footage } from "@repo/content";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { sceneWindows } from "./timing";

const SCRIPT = fileURLToPath(new URL("../python/motion.py", import.meta.url));

export async function prepareAd({ imagesDir, propsPath, footage }: { imagesDir: string; propsPath: string; footage: (Footage | null)[] }): Promise<void> {
  const python = process.env.AD_PYTHON;
  if (!python) throw new Error("AD_PYTHON is not set");
  const props = RenderPropsSchema.parse(JSON.parse(readFileSync(propsPath, "utf8")));
  if (!props.ad) return;
  const plan = sceneWindows(props.scenes, props.voiceMs, props.fps).map((w, i) => ({
    frames: w.durationInFrames,
    // null: a drawn scene (still-{i}.jpg), the product, or the plan B clip.
    start: props.ad!.clipScene === i ? null : (footage[i]?.startSec ?? null),
    clip: footage[i]?.link ?? null,
    // A clip of our own library starts where a person chose; the reveal needs a quiet place, not action.
    free: Boolean(footage[i]?.link) && i < props.ad!.staged - 1,
  }));
  const { stdout } = await promisify(execFile)(python, ["-I", SCRIPT, imagesDir, JSON.stringify(plan)], { timeout: 6 * 60_000, maxBuffer: 1024 * 1024 });
  if (stdout.trim()) console.log(stdout.trim());
}
