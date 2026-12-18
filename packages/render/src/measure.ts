// Step 12: measurements for QA, taken on GitHub Actions right after the render with the ffmpeg
// that ships with Remotion (a slim build: no blackdetect/volumedetect, so we decode small raw
// frames and 16 kHz PCM and compute in JS with @repo/content's analyzers).
import { QaMeasurementsSchema, analyzeAudio, analyzeFrames, type QaMeasurements } from "@repo/content";
import { spawn } from "node:child_process";

/** Runs `remotion ffmpeg|ffprobe …` and returns stdout. */
export type FfRunner = (tool: "ffmpeg" | "ffprobe", args: string[]) => Promise<Buffer>;

export const remotionFf: FfRunner = (tool, args) =>
  new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "remotion", tool, ...args], { shell: process.platform === "win32" });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${tool} exited ${code}: ${Buffer.concat(err).toString("utf8").slice(-300)}`)),
    );
  });

const FRAME_W = 64;
const FRAME_H = 114;
const FRAME_FPS = 2;
const AUDIO_RATE = 16_000;

/** 16-bit PCM samples of a WAV file (the data chunk). */
export function wavSamples(wav: Buffer): Int16Array {
  let off = 12;
  while (off + 8 <= wav.length) {
    const id = wav.toString("ascii", off, off + 4);
    const size = wav.readUInt32LE(off + 4);
    if (id === "data") {
      const end = Math.min(wav.length, off + 8 + size);
      const bytes = wav.subarray(off + 8, end - ((end - off - 8) % 2));
      return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    }
    off += 8 + size + (size % 2);
  }
  return new Int16Array();
}

export function splitFrames(raw: Buffer, width = FRAME_W, height = FRAME_H): Uint8Array[] {
  const size = width * height;
  const frames: Uint8Array[] = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(new Uint8Array(raw.subarray(o, o + size)));
  return frames;
}

export function parseProbe(json: string): Pick<QaMeasurements, "width" | "height" | "fps" | "durationSec" | "hasAudio"> {
  const p = JSON.parse(json) as { streams?: { codec_type?: string; width?: number; height?: number; r_frame_rate?: string }[]; format?: { duration?: string } };
  const video = p.streams?.find((s) => s.codec_type === "video");
  const [num, den] = (video?.r_frame_rate ?? "0/1").split("/").map(Number);
  return {
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps: Math.round(((num ?? 0) / (den || 1)) * 100) / 100,
    durationSec: Math.round(Number(p.format?.duration ?? 0) * 100) / 100,
    hasAudio: Boolean(p.streams?.some((s) => s.codec_type === "audio")),
  };
}

export async function measureVideo(videoPath: string, wavPath: string, ff: FfRunner = remotionFf): Promise<QaMeasurements> {
  const probe = parseProbe(
    (await ff("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate", "-show_entries", "format=duration", "-of", "json", videoPath])).toString("utf8"),
  );
  let audio = { silences: [] as QaMeasurements["silences"], meanDb: -100 };
  if (probe.hasAudio) {
    await ff("ffmpeg", ["-v", "error", "-y", "-i", videoPath, "-vn", "-ac", "1", "-ar", String(AUDIO_RATE), "-c:a", "pcm_s16le", wavPath]);
    const { readFileSync } = await import("node:fs");
    audio = analyzeAudio(wavSamples(readFileSync(wavPath)), AUDIO_RATE);
  }
  const raw = await ff("ffmpeg", [
    "-v", "error", "-i", videoPath, "-an", "-vf", `scale=${FRAME_W}:${FRAME_H},format=gray`, "-r", String(FRAME_FPS), "-c:v", "rawvideo", "-f", "image2pipe", "pipe:1",
  ]);
  const frames = analyzeFrames(splitFrames(raw), FRAME_FPS);
  return QaMeasurementsSchema.parse({ ...probe, ...audio, ...frames });
}
