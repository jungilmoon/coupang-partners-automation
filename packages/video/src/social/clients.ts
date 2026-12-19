// Step 13: clients for social uploads from the environment. Production refuses to run without
// R2, the token key and the Google OAuth client, so an upload never fails half-configured.
import { presignR2Url, r2CredentialsFromEnv, socialTokenKeyFromEnv } from "@repo/content";
import { createMemoryStorage, createR2Storage, type ObjectStorage } from "../voice/clients";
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
  /** A 1-hour GET URL for an R2 object (Threads downloads the video from it); null without R2. */
  presign: (key: string) => string | null;
}

export function createSocialClients(env: Env, { fetch = globalThis.fetch }: { fetch?: Fetch } = {}): SocialClients {
  const r2 = r2CredentialsFromEnv(env);
  const key = socialTokenKeyFromEnv(env);
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const missing = [!r2 && "R2_*", !key && "SOCIAL_TOKEN_KEY", !clientId && "GOOGLE_OAUTH_CLIENT_ID", !clientSecret && "GOOGLE_OAUTH_CLIENT_SECRET"].filter(Boolean);
  if (missing.length > 0 && (env.NODE_ENV === "production" || !key)) {
    throw new Error(`Social uploads are not configured: set ${missing.join(", ")}`);
  }
  return {
    storage: r2 ? createR2Storage(r2, { fetch }) : createMemoryStorage(),
    key: key!,
    youtube: (refreshToken) => createYoutubeUploader({ clientId: clientId ?? "", clientSecret: clientSecret ?? "", refreshToken, fetch }),
    threads: (token, userId) => createThreadsClient({ token, userId, fetch }),
    presign: (objectKey) => (r2 ? presignR2Url(r2, { key: objectKey, expiresSec: 3600 }) : null),
  };
}
