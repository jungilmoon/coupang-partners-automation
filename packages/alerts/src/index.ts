// @repo/alerts: Telegram error alerts (step 9). Disabled when not configured (local dev).
// Never throws, never sends secrets, and sends the same alert at most once per 10 minutes.

const TEN_MINUTES = 10 * 60 * 1000;
const MAX_TEXT = 3500;

/** Env vars whose values must never appear in an alert. */
const SECRET_ENV_KEYS = [
  "TELEGRAM_BOT_TOKEN",
  "REVALIDATE_SECRET",
  "COUPANG_ACCESS_KEY",
  "COUPANG_SECRET_KEY",
  "ANTHROPIC_API_KEY",
  "CLOUDFLARE_TUNNEL_TOKEN",
  "YOUTUBE_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_TTS_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "CLOUDFLARE_AI_TOKEN",
  "GITHUB_RENDER_TOKEN",
  "RENDER_CALLBACK_SECRET",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "SOCIAL_TOKEN_KEY",
  "THREADS_APP_SECRET",
  "INSTAGRAM_APP_SECRET",
  "COVERR_API_KEY",
  "PIXABAY_API_KEY",
  "AD_CLIP_API_KEY",
] as const;

function envSecrets(env: Record<string, string | undefined>): string[] {
  const out: string[] = [];
  for (const key of SECRET_ENV_KEYS) {
    const v = env[key]?.trim();
    if (v && v.length >= 6) out.push(v);
  }
  // The password inside DATABASE_URL (the whole URL is also covered by the user:pass@ pattern).
  try {
    const pw = env.DATABASE_URL ? decodeURIComponent(new URL(env.DATABASE_URL).password) : "";
    if (pw.length >= 4) out.push(pw);
  } catch {
    // not a URL
  }
  return out;
}

const PATTERNS: [RegExp, string][] = [
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, "$1[redacted]@"],
  [/Authorization:\s*[^\n]*/gi, "Authorization: [redacted]"],
  [/CEA\s+algorithm=[^\n]*/gi, "CEA [redacted]"],
  [/sk-ant-[A-Za-z0-9_-]+/g, "[redacted]"],
  [/([?&](?:secret|key|signature|token|access[-_]?key)=)[^&\s]*/gi, "$1[redacted]"],
];

/** Removes API keys, auth headers, request signatures and any extra secret strings. */
export function sanitizeForAlert(text: string, extraSecrets: (string | undefined)[] = []): string {
  let out = text;
  for (const secret of extraSecrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

type Env = Record<string, string | undefined>;

export function createAlerter({
  env,
  fetch: doFetch,
  now = () => Date.now(),
}: {
  env: Env;
  fetch: typeof fetch;
  now?: () => number;
}) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  const lastSent = new Map<string, number>();
  const secrets = envSecrets(env);

  async function notify({ title, detail, key }: { title: string; detail?: string; key?: string }): Promise<boolean> {
    if (!token || !chatId) return false;
    const dedupeKey = key ?? title;
    const t = now();
    const previous = lastSent.get(dedupeKey);
    if (previous !== undefined && t - previous < TEN_MINUTES) return false;
    lastSent.set(dedupeKey, t);

    const head = `[캐시픽] ${sanitizeForAlert(title, secrets)}`;
    let text = head;
    if (detail) {
      const body = sanitizeForAlert(detail, secrets);
      text = `${head}\n${body}`.slice(0, MAX_TEXT);
    }
    try {
      const res = await doFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  return { notify };
}
