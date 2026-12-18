// Voice clients from the environment. Development without keys gets a silent mock TTS and memory
// storage; production without keys refuses to run, so no silent narration reaches the real bucket.
import { DEFAULT_TTS_VOICE, r2CredentialsFromEnv, signR2Request, type ContentDb, type R2Credentials } from "@repo/content";
import { createGoogleTts, createMockTts, type Tts } from "./google-tts";

type Env = Record<string, string | undefined>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Step 12: reads back our own files (the narration and the render manifest for QA). */
  get(key: string): Promise<Buffer>;
}

export function createR2Storage(creds: R2Credentials, { fetch = globalThis.fetch, now = () => new Date() }: { fetch?: Fetch; now?: () => Date } = {}): ObjectStorage {
  return {
    async put(key, body, contentType) {
      const { url, headers } = signR2Request(creds, { method: "PUT", key, body, contentType, now: now() });
      const res = await fetch(url, { method: "PUT", headers, body });
      if (!res.ok) throw new Error(`R2 upload failed: HTTP ${res.status}`);
    },
    async get(key) {
      const { url, headers } = signR2Request(creds, { method: "GET", key, now: now() });
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`R2 download failed: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

export function createMemoryStorage(): ObjectStorage & { objects: Map<string, { body: Buffer; contentType: string }> } {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    objects,
    async put(key, body, contentType) {
      objects.set(key, { body, contentType });
    },
    async get(key) {
      const o = objects.get(key);
      if (!o) throw new Error(`R2 download failed: HTTP 404`);
      return o.body;
    },
  };
}

export interface VoiceClients {
  tts: Tts;
  storage: ObjectStorage;
  mock: boolean;
}

export function createVoiceClients(_db: ContentDb, env: Env, { fetch = globalThis.fetch }: { fetch?: Fetch } = {}): VoiceClients {
  const key = env.GOOGLE_TTS_API_KEY?.trim();
  const r2 = r2CredentialsFromEnv(env);
  if (env.NODE_ENV === "production" && (!key || !r2)) {
    const missing = [!key && "GOOGLE_TTS_API_KEY", !r2 && "R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET"].filter(Boolean);
    throw new Error(`Voice is not configured in production: set ${missing.join(", ")}`);
  }
  if (!key || !r2) return { tts: createMockTts(), storage: createMemoryStorage(), mock: true };
  return {
    tts: createGoogleTts({ apiKey: key, voice: env.GOOGLE_TTS_VOICE?.trim() || DEFAULT_TTS_VOICE, fetch }),
    storage: createR2Storage(r2, { fetch }),
    mock: false,
  };
}
