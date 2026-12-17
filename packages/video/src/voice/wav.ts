// 16-bit mono PCM WAV helpers. Google TTS (LINEAR16) returns a WAV per scene; we join the raw
// samples with short silences, so durations are exact and no audio tool (ffmpeg) is needed.

const BYTES_PER_SAMPLE = 2;

export function buildWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * BYTES_PER_SAMPLE, 28);
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Reads the fmt and data chunks of a PCM WAV. */
export function parseWav(wav: Buffer): { sampleRate: number; channels: number; bitsPerSample: number; data: Buffer } {
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let fmt: { sampleRate: number; channels: number; bitsPerSample: number; format: number } | null = null;
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      fmt = {
        format: wav.readUInt16LE(body),
        channels: wav.readUInt16LE(body + 2),
        sampleRate: wav.readUInt32LE(body + 4),
        bitsPerSample: wav.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      if (!fmt || fmt.format !== 1) throw new Error("WAV is not PCM");
      const end = Math.min(wav.length, body + size);
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, bitsPerSample: fmt.bitsPerSample, data: wav.subarray(body, end) };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

export const pcmDurationMs = (pcm: Buffer, sampleRate: number) => Math.round((pcm.length / BYTES_PER_SAMPLE / sampleRate) * 1000);

export const silence = (ms: number, sampleRate: number) => Buffer.alloc(Math.round((ms * sampleRate) / 1000) * BYTES_PER_SAMPLE);
