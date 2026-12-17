// Sound effects are synthesized in code (no third-party audio, no licence questions).
import { describe, expect, it } from "vitest";
import { SFX, SFX_RATE, synthesize, wavFile } from "./sfx";

const peak = (pcm: Int16Array) => pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0) / 32768;
const rms = (pcm: Int16Array) => Math.sqrt(pcm.reduce((s, v) => s + (v / 32768) ** 2, 0) / pcm.length);

describe("synthesized sound effects", () => {
  it.each(Object.keys(SFX) as (keyof typeof SFX)[])("%s has the planned length, is audible and never clips", (name) => {
    const pcm = synthesize(name);
    expect(pcm.length).toBe(Math.round((SFX[name].ms / 1000) * SFX_RATE));
    expect(rms(pcm)).toBeGreaterThan(0.01);
    expect(peak(pcm)).toBeLessThanOrEqual(0.7);
  });

  it("is deterministic (same bytes every render)", () => {
    expect(Buffer.from(synthesize("whoosh").buffer).equals(Buffer.from(synthesize("whoosh").buffer))).toBe(true);
  });

  it("writes a 16-bit mono WAV", () => {
    const wav = wavFile(synthesize("pop"));
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(SFX_RATE);
    expect(wav.readUInt16LE(34)).toBe(16);
  });
});
