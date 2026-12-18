// Step 12: parsing the ffmpeg outputs used for QA measurements (fake runner, no ffmpeg needed).
import { describe, expect, it } from "vitest";
import { measureVideo, parseProbe, splitFrames, wavSamples, type FfRunner } from "./measure";

function wav(samples: number[], rate = 16000): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

describe("QA measurement parsing", () => {
  it("reads size, frame rate, length and audio from ffprobe JSON", () => {
    const json = JSON.stringify({
      streams: [{ codec_type: "video", width: 1080, height: 1920, r_frame_rate: "30/1" }, { codec_type: "audio", r_frame_rate: "0/0" }],
      format: { duration: "34.219000" },
    });
    expect(parseProbe(json)).toEqual({ width: 1080, height: 1920, fps: 30, durationSec: 34.22, hasAudio: true });
  });

  it("reads WAV samples and splits raw frames", () => {
    expect([...wavSamples(wav([1, -2, 300]))]).toEqual([1, -2, 300]);
    expect(splitFrames(Buffer.alloc(64 * 114 * 3 + 5))).toHaveLength(3);
  });

  it("measures a render end to end with a fake ffmpeg", async () => {
    const tone = Array.from({ length: 16000 * 3 }, (_, i) => (i > 16000 && i < 16000 * 2.5 ? 0 : Math.round(6000 * Math.sin(i / 3))));
    const files = new Map<string, Buffer>();
    const ff: FfRunner = async (tool, args) => {
      if (tool === "ffprobe") {
        return Buffer.from(JSON.stringify({ streams: [{ codec_type: "video", width: 1080, height: 1920, r_frame_rate: "30/1" }, { codec_type: "audio" }], format: { duration: "3.0" } }));
      }
      if (args.includes("pcm_s16le")) {
        files.set(args.at(-1)!, wav(tone));
        return Buffer.alloc(0);
      }
      const frame = (v: number) => Buffer.alloc(64 * 114, v);
      return Buffer.concat([frame(90), frame(0), frame(0), frame(120), frame(100), frame(110)]);
    };
    const { writeFileSync, mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "measure-"));
    const wavPath = join(dir, "a.wav");
    const realFf: FfRunner = async (tool, args) => {
      const out = await ff(tool, args);
      if (files.has(wavPath)) writeFileSync(wavPath, files.get(wavPath)!);
      return out;
    };
    const m = await measureVideo("video.mp4", wavPath, realFf);
    expect(m).toMatchObject({ width: 1080, height: 1920, fps: 30, durationSec: 3, hasAudio: true });
    expect(m.silences).toEqual([{ startMs: 1000, endMs: 2500 }]);
    expect(m.blackRanges).toEqual([{ startMs: 500, endMs: 1500 }]);
  });
});
