// Step 13: clients for social uploads from the environment. Production refuses to run without R2
// and the token key, so an upload never fails half-configured. The Google OAuth client is checked
// only when a YouTube client is built (13-3: Threads and Instagram jobs do not need it).
import { presignR2Url, r2CredentialsFromEnv, socialTokenKeyFromEnv } from "@repo/content";
import { createMemoryStorage, createR2Storage, type ObjectStorage } from "../voice/clients";
import { createInstagramClient, type InstagramClient } from "./instagram";
import { createThreadsClient, type ThreadsClient } from "./threads";
import { createYoutubeUploader, type YoutubeUploader } from "./youtube";

type Env = Record<string, string | undefined>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface SocialClients {
  storage: ObjectStorage;
  key: Buffer;
  youtube: (refreshToken: string) => YoutubeUploader;
  /** Step 13-2: the Threads account's long-lived token and user id. */
  threads: (token: string, userId: string) => ThreadsClient;
  /** Step 13-3: the Instagram professional account's long-lived token and user id. */
  instagram: (token: string, userId: string) => InstagramClient;
  /** A 1-hour GET URL for an R2 object (Threads and Instagram download from it); null without R2. */
  presign: (key: string) => string | null;
}

export function createSocialClients(env: Env, { fetch = globalThis.fetch }: { fetch?: Fetch } = {}): SocialClients {
  const r2 = r2CredentialsFromEnv(env);
  const key = socialTokenKeyFromEnv(env);
  const missing = [!r2 && "R2_*", !key && "SOCIAL_TOKEN_KEY"].filter(Boolean);
  if (missing.length > 0 && (env.NODE_ENV === "production" || !key)) {
    throw new Error(`Social uploads are not configured: set ${missing.join(", ")}`);
  }
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  return {
    storage: r2 ? createR2Storage(r2, { fetch }) : createMemoryStorage(),
    key: key!,
    youtube: (refreshToken) => {
      if ((!clientId || !clientSecret) && env.NODE_ENV === "production") {
        throw new Error("YouTube uploads are not configured: set GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET");
      }
      return createYoutubeUploader({ clientId: clientId ?? "", clientSecret: clientSecret ?? "", refreshToken, fetch });
    },
    threads: (token, userId) => createThreadsClient({ token, userId, fetch }),
    instagram: (token, userId) => createInstagramClient({ token, userId, fetch }),
    presign: (objectKey) => (r2 ? presignR2Url(r2, { key: objectKey, expiresSec: 3600 }) : null),
  };
}
