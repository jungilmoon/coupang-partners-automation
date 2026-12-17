// Sound effects synthesized in code: a soft "whoosh" for scene changes, a "pop" for arrows and
// checks, a "ding" for the end card. No third-party audio, so no licence questions.

export const SFX_RATE = 44_100;
export const SFX = {
  whoosh: { ms: 420 },
  pop: { ms: 140 },
  ding: { ms: 900 },
} as const;
export type SfxName = keyof typeof SFX;

/** Small deterministic noise source (same bytes every render). */
function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff - 0.5;
  };
}

export function synthesize(name: SfxName): Int16Array {
  const n = Math.round((SFX[name].ms / 1000) * SFX_RATE);
  const out = new Int16Array(n);
  const rnd = noise(7);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SFX_RATE;
    const u = i / n;
    let v = 0;
    if (name === "whoosh") {
      // Filtered noise whose brightness rises then falls, with a swell envelope.
      const cutoff = 0.02 + 0.25 * Math.sin(Math.PI * u);
      lp += cutoff * (rnd() - lp);
      v = lp * 3.2 * Math.sin(Math.PI * u) ** 1.5;
    } else if (name === "pop") {
      // A quick downward pitch blip.
      const f = 900 - 600 * u;
      v = Math.sin(2 * Math.PI * f * t) * Math.exp(-u * 7) * 0.55;
    } else {
      // A bell: two partials with a long decay.
      v = (Math.sin(2 * Math.PI * 1318.5 * t) * 0.5 + Math.sin(2 * Math.PI * 1975.5 * t) * 0.25) * Math.exp(-u * 4.5) * 0.8;
    }
    out[i] = Math.round(Math.max(-0.7, Math.min(0.7, v)) * 32767);
  }
  return out;
}

export function wavFile(pcm: Int16Array, rate = SFX_RATE): Buffer {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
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
