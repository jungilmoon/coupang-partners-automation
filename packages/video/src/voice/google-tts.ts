// Google Cloud Text-to-Speech (free tier, Chirp 3 HD Korean voices). The key goes in a header,
// never in the URL, and never into error messages.
import { DEFAULT_TTS_VOICE, NARRATION_CHARS_PER_SEC, TTS_SPEAKING_RATE } from "@repo/content";
import { parseWav, silence } from "./wav";

export const TTS_SAMPLE_RATE = 24_000;
const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";

export interface Tts {
  readonly voice: string;
  readonly sampleRate: number;
  /** 16-bit mono PCM samples at `sampleRate`. */
  synthesize(text: string): Promise<Buffer>;
}

export class GoogleTtsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GoogleTtsError";
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createGoogleTts({
  apiKey,
  voice = DEFAULT_TTS_VOICE,
  fetch = globalThis.fetch,
}: {
  apiKey: string;
  voice?: string;
  fetch?: Fetch;
}): Tts {
  const languageCode = voice.split("-").slice(0, 2).join("-");
  return {
    voice,
    sampleRate: TTS_SAMPLE_RATE,
    async synthesize(text) {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode, name: voice },
          audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: TTS_SAMPLE_RATE, speakingRate: TTS_SPEAKING_RATE },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { audioContent?: string; error?: { message?: string } };
      if (!res.ok || !body.audioContent) {
        const detail = (body.error?.message ?? "").split(apiKey).join("[redacted]").slice(0, 200);
        throw new GoogleTtsError(res.status, `Google TTS failed: HTTP ${res.status}${detail ? ` (${detail})` : ""}`);
      }
      const wav = parseWav(Buffer.from(body.audioContent, "base64"));
      if (wav.sampleRate !== TTS_SAMPLE_RATE || wav.channels !== 1 || wav.bitsPerSample !== 16) {
        throw new GoogleTtsError(res.status, `Google TTS returned unexpected audio (${wav.sampleRate}Hz, ${wav.channels}ch, ${wav.bitsPerSample}bit)`);
      }
      return Buffer.from(wav.data);
    },
  };
}

/** Development stand-in: silence as long as the text would take to read. Never used in production. */
export function createMockTts(): Tts {
  return {
    voice: "mock-silence",
    sampleRate: TTS_SAMPLE_RATE,
    async synthesize(text) {
      const chars = [...text.replace(/\s+/g, "")].length;
      return silence(Math.round((chars / NARRATION_CHARS_PER_SEC) * 1000), TTS_SAMPLE_RATE);
    },
  };
}
