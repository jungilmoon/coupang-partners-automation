// Step 11-3b: starts the GitHub Actions render (workflow_dispatch on render.yml). The token is a
// fine-grained token limited to this repository's Actions; it goes in a header only. Production
// without R2 or the token refuses to run, so a render never silently goes nowhere.
import { presignR2Url, r2CredentialsFromEnv, type ContentDb } from "@repo/content";
import { createAdImages, createHiggsfieldClips, type AdClips, type AdImages } from "../ad";
import { createWorkersAiImages, type BackdropImages } from "../backdrops/workers-ai";
import { reserveDailyCall } from "../references/usage";
import { createMemoryStorage, createR2Storage, type ObjectStorage } from "../voice/clients";

type Env = Record<string, string | undefined>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const RENDER_WORKFLOW = "render.yml";
export const DEFAULT_RENDER_REPO = "jungilmoon/coupang-partners-automation";
/** Renders per KST day (about 8 Actions minutes each; the free 2,000 minutes a month are shared with CI). */
export const RENDER_DAILY_LIMIT = 10;

/** Records each run in api_usage before it starts and stops at RENDER_DAILY_LIMIT a day. */
export function withRenderDailyLimit(dispatcher: RenderDispatcher, db: ContentDb, now: () => Date = () => new Date()): RenderDispatcher {
  return {
    async dispatch(inputs) {
      await reserveDailyCall(db, { provider: "github-actions", endpoint: "render", limit: RENDER_DAILY_LIMIT, now: now() });
      await dispatcher.dispatch(inputs);
    },
  };
}

export class GithubDispatchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GithubDispatchError";
  }
}

export interface RenderDispatcher {
  dispatch(inputs: { code: string; render_id: string }): Promise<void>;
}

export function createGithubDispatcher({
  token,
  repo,
  ref = "main",
  fetch = globalThis.fetch,
}: {
  token: string;
  repo: string;
  ref?: string;
  fetch?: Fetch;
}): RenderDispatcher {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.includes("..")) throw new Error(`invalid GitHub repo "${repo}"`);
  return {
    async dispatch(inputs) {
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${RENDER_WORKFLOW}/dispatches`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "content-type": "application/json",
          "user-agent": "cashpick-worker",
        },
        body: JSON.stringify({ ref, inputs }),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      const detail = (body.message ?? "").split(token).join("[redacted]").slice(0, 200);
      throw new GithubDispatchError(res.status, `GitHub workflow dispatch failed: HTTP ${res.status}${detail ? ` (${detail})` : ""}`);
    },
  };
}

export interface RenderClients {
  storage: ObjectStorage;
  /** null when CLOUDFLARE_AI_TOKEN is not set: the video renders without AI backgrounds. */
  images: BackdropImages | null;
  /** Ad-style pictures (same free token) and the paid plan B clip (null without its keys). */
  adImages: AdImages | null;
  clips: AdClips | null;
  presign: (key: string) => string;
  dispatcher: RenderDispatcher;
  mock: boolean;
}

export function createRenderClients(db: ContentDb, env: Env, { fetch = globalThis.fetch }: { fetch?: Fetch } = {}): RenderClients {
  const r2 = r2CredentialsFromEnv(env);
  const token = env.GITHUB_RENDER_TOKEN?.trim();
  const aiToken = env.CLOUDFLARE_AI_TOKEN?.trim();
  const clipId = env.HIGGSFIELD_API_KEY_ID?.trim();
  const clipSecret = env.HIGGSFIELD_API_KEY_SECRET?.trim();
  if (env.NODE_ENV === "production" && (!r2 || !token)) {
    const missing = [!token && "GITHUB_RENDER_TOKEN", !r2 && "R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET"].filter(Boolean);
    throw new Error(`Rendering is not configured in production: set ${missing.join(", ")}`);
  }
  const images = r2 && aiToken ? createWorkersAiImages({ accountId: r2.accountId, token: aiToken, db, fetch }) : null;
  if (!r2 || !token) {
    return {
      storage: createMemoryStorage(),
      images: null,
      adImages: null,
      clips: null,
      presign: (key) => `https://mock-r2.invalid/${key}`,
      dispatcher: { dispatch: async () => undefined },
      mock: true,
    };
  }
  return {
    storage: createR2Storage(r2, { fetch }),
    images,
    adImages: aiToken ? createAdImages({ accountId: r2.accountId, token: aiToken, db, fetch }) : null,
    clips: clipId && clipSecret ? createHiggsfieldClips({ keyId: clipId, keySecret: clipSecret, db, fetch }) : null,
    presign: (key) => presignR2Url(r2, { key, expiresSec: 3600 }),
    dispatcher: withRenderDailyLimit(createGithubDispatcher({ token, repo: env.GITHUB_RENDER_REPO?.trim() || DEFAULT_RENDER_REPO, fetch }), db),
    mock: false,
  };
}
