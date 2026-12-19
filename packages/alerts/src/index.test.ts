// Step 9: Telegram error alerts. fetch is always injected (no network). Secrets never reach
// Telegram, the same alert is sent at most once per 10 minutes, and notify() never throws.
import { describe, expect, it, vi } from "vitest";
import * as alerts from "./index";

type Notify = (input: { title: string; detail?: string; key?: string }) => Promise<boolean>;
type CreateAlerter = (opts: {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  now?: () => number;
}) => { notify: Notify };
type SanitizeForAlert = (text: string, extraSecrets?: string[]) => string;

// Imported through the namespace so the suite runs (and fails per test) before the exports exist.
const createAlerter = (opts: Parameters<CreateAlerter>[0]) =>
  (alerts as unknown as { createAlerter: CreateAlerter }).createAlerter(opts);
const sanitizeForAlert: SanitizeForAlert = (text, extra) =>
  (alerts as unknown as { sanitizeForAlert: SanitizeForAlert }).sanitizeForAlert(text, extra);

const TOKEN = "7123456789:AAHfakeTokenValue_abcdefghijklmnop";
const CHAT_ID = "-1001234567890";
const ENV = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT_ID };
const TEN_MINUTES = 10 * 60 * 1000;

function okFetch() {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{"ok":true}', { status: 200 }));
}

function sentText(fetchMock: ReturnType<typeof okFetch>, call = 0): string {
  const init = fetchMock.mock.calls[call]![1]!;
  return (JSON.parse(String(init.body)) as { text: string }).text;
}

function rawBody(fetchMock: ReturnType<typeof okFetch>, call = 0): string {
  return String(fetchMock.mock.calls[call]![1]!.body);
}

describe("createAlerter: disabled without Telegram settings", () => {
  it.each([
    ["no token", { TELEGRAM_CHAT_ID: CHAT_ID }],
    ["no chat id", { TELEGRAM_BOT_TOKEN: TOKEN }],
    ["empty token", { TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: CHAT_ID }],
    ["empty chat id", { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: "" }],
    ["nothing set", {}],
  ])("returns false and never calls fetch (%s)", async (_label, env) => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env, fetch: fetchMock as unknown as typeof fetch });
    await expect(alerter.notify({ title: "작업 실패", detail: "goldbox" })).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("createAlerter: sending", () => {
  it("POSTs JSON to the Telegram sendMessage endpoint and returns true on HTTP ok", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });

    await expect(alerter.notify({ title: "작업 실패: goldbox", detail: "boom" })).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init!.method).toBe("POST");
    expect(new Headers(init!.headers).get("content-type")).toContain("application/json");
    expect(JSON.parse(String(init!.body))).toEqual({
      chat_id: CHAT_ID,
      text: "[캐시픽] 작업 실패: goldbox\nboom",
      disable_web_page_preview: true,
    });
  });

  it("sends only the prefixed title when there is no detail", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "워커 시작" });
    expect(sentText(fetchMock)).toBe("[캐시픽] 워커 시작");
  });

  it("truncates a long detail so the whole text stays within 3500 characters", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "긴 오류", detail: "x".repeat(10_000) });
    const text = sentText(fetchMock);
    expect(text.length).toBeLessThanOrEqual(3500);
    expect(text.startsWith("[캐시픽] 긴 오류\n")).toBe(true);
    expect(text).toContain("xxxx");
  });

  it("returns false (does not throw) when fetch rejects", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await expect(alerter.notify({ title: "네트워크 오류" })).resolves.toBe(false);
  });

  it("returns false (does not throw) when Telegram answers with a non-ok status", async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":false}', { status: 500 }));
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await expect(alerter.notify({ title: "텔레그램 오류" })).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("createAlerter: secrets never reach Telegram", () => {
  it("removes the values of known secret env vars wherever they appear (policy review)", async () => {
    const env = {
      ...ENV,
      REVALIDATE_SECRET: "rv-0123456789abcdef",
      COUPANG_SECRET_KEY: "cp-secret-zzzz",
      COUPANG_ACCESS_KEY: "cp-access-yyyy",
      ANTHROPIC_API_KEY: "plainkey-without-prefix",
      CLOUDFLARE_TUNNEL_TOKEN: "eyJtunneltoken",
      YOUTUBE_API_KEY: "yt-key-123456",
      GEMINI_API_KEY: "gm-key-123456",
      GOOGLE_TTS_API_KEY: "tts-key-123456",
      R2_ACCESS_KEY_ID: "r2-access-123456",
      R2_SECRET_ACCESS_KEY: "r2-secret-123456",
      CLOUDFLARE_AI_TOKEN: "cf-ai-token-123456",
      GITHUB_RENDER_TOKEN: "github_pat_render_123456",
      RENDER_CALLBACK_SECRET: "render-cb-secret-123456",
      GOOGLE_OAUTH_CLIENT_SECRET: "GOCSPX-oauth-secret-1",
      SOCIAL_TOKEN_KEY: "c29jaWFsLXRva2VuLWtleQ==",
      THREADS_APP_SECRET: "threads-app-secret-123456",
      INSTAGRAM_APP_SECRET: "instagram-app-secret-123456",
      DATABASE_URL: "postgresql://postgres.abc:SuperS3cretPw@aws-0.pooler.supabase.com:5432/postgres",
    };
    const fetchMock = okFetch();
    const alerter = createAlerter({ env, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({
      title: "오류",
      detail: "rv-0123456789abcdef cp-secret-zzzz cp-access-yyyy plainkey-without-prefix eyJtunneltoken SuperS3cretPw yt-key-123456 gm-key-123456 tts-key-123456 r2-access-123456 r2-secret-123456 cf-ai-token-123456 github_pat_render_123456 render-cb-secret-123456 GOCSPX-oauth-secret-1 c29jaWFsLXRva2VuLWtleQ== threads-app-secret-123456 instagram-app-secret-123456",
    });
    const body = rawBody(fetchMock);
    for (const v of ["rv-0123456789abcdef", "cp-secret-zzzz", "cp-access-yyyy", "plainkey-without-prefix", "eyJtunneltoken", "SuperS3cretPw", "yt-key-123456", "gm-key-123456", "tts-key-123456", "r2-access-123456", "r2-secret-123456", "cf-ai-token-123456", "github_pat_render_123456", "render-cb-secret-123456", "GOCSPX-oauth-secret-1", "c29jaWFsLXRva2VuLWtleQ==", "threads-app-secret-123456", "instagram-app-secret-123456"]) {
      expect(body).not.toContain(v);
    }
  });

  it("removes the password part of user:password@host URLs", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "DB 오류", detail: "connect failed: postgres://app:hunter2@db.example.invalid:5432/x" });
    const text = sentText(fetchMock);
    expect(text).not.toContain("hunter2");
    expect(text).toContain("postgres://app:[redacted]@db.example.invalid");
  });

  it("removes Authorization header values", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "HTTP 401", detail: "request failed. Authorization: Bearer abc.def.ghi" });
    const text = sentText(fetchMock);
    expect(text).not.toContain("abc.def.ghi");
    expect(text).toContain("[redacted]");
  });

  it("removes Coupang CEA signatures", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    const sig = "CEA algorithm=HmacSHA256, access-key=AK123, signed-date=261127T000000Z, signature=deadbeefcafebabe";
    await alerter.notify({ title: "쿠팡 오류", detail: `HTTP 401 with header ${sig}` });
    const text = sentText(fetchMock);
    expect(text).not.toContain("AK123");
    expect(text).not.toContain("deadbeefcafebabe");
    expect(text).toContain("[redacted]");
  });

  it("removes Anthropic API keys", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "LLM 오류", detail: "invalid x-api-key sk-ant-api03-AbCdEf_123-xyz" });
    const text = sentText(fetchMock);
    expect(text).not.toContain("AbCdEf");
    expect(text).toContain("[redacted]");
  });

  it("removes secret, key, signature and token query values but keeps harmless ones", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({
      title: "요청 실패",
      detail: "GET https://x.invalid/a?secret=s3cr3t&key=k3y&signature=s1g&token=t0k3n&limit=5",
    });
    const text = sentText(fetchMock);
    for (const secret of ["s3cr3t", "k3y", "s1g", "t0k3n"]) expect(text).not.toContain(secret);
    expect(text).toContain("limit=5");
    expect(text).toContain("[redacted]");
  });

  it("removes the bot token itself from the title and the detail", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({
      title: `token ${TOKEN} leaked`,
      detail: `POST https://api.telegram.org/bot${TOKEN}/sendMessage failed`,
    });
    expect(rawBody(fetchMock)).not.toContain(TOKEN);
    expect(rawBody(fetchMock)).not.toContain("AAHfakeTokenValue");
    expect(sentText(fetchMock)).toContain("[redacted]");
  });

  it("sanitizes secrets in the title too", async () => {
    const fetchMock = okFetch();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch });
    await alerter.notify({ title: "x-api-key sk-ant-api03-TitleSecret" });
    expect(sentText(fetchMock)).not.toContain("TitleSecret");
  });
});

describe("createAlerter: dedupe for 10 minutes", () => {
  function clock(start = Date.parse("2026-11-27T00:00:00Z")) {
    let t = start;
    return { now: () => t, advance: (ms: number) => void (t += ms) };
  }

  it("sends the same title only once within 10 minutes", async () => {
    const fetchMock = okFetch();
    const c = clock();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });

    await expect(alerter.notify({ title: "작업 실패: goldbox" })).resolves.toBe(true);
    c.advance(TEN_MINUTES - 1000);
    await expect(alerter.notify({ title: "작업 실패: goldbox", detail: "again" })).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a different key right away", async () => {
    const fetchMock = okFetch();
    const c = clock();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });

    await alerter.notify({ title: "작업 실패: goldbox" });
    await expect(alerter.notify({ title: "작업 실패: price-check" })).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses an explicit key instead of the title", async () => {
    const fetchMock = okFetch();
    const c = clock();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });

    await alerter.notify({ title: "작업 실패 (1)", key: "job:goldbox" });
    await expect(alerter.notify({ title: "작업 실패 (2)", key: "job:goldbox" })).resolves.toBe(false);
    await expect(alerter.notify({ title: "작업 실패 (1)", key: "job:price-check" })).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends the same key again after 10 minutes", async () => {
    const fetchMock = okFetch();
    const c = clock();
    const alerter = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });

    await alerter.notify({ title: "작업 실패: goldbox" });
    c.advance(TEN_MINUTES);
    await expect(alerter.notify({ title: "작업 실패: goldbox" })).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps dedupe state per alerter", async () => {
    const fetchMock = okFetch();
    const c = clock();
    const a = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });
    const b = createAlerter({ env: ENV, fetch: fetchMock as unknown as typeof fetch, now: c.now });
    await a.notify({ title: "같은 제목" });
    await expect(b.notify({ title: "같은 제목" })).resolves.toBe(true);
  });
});

describe("sanitizeForAlert", () => {
  it("leaves harmless text alone", () => {
    expect(sanitizeForAlert("Topic 4 not found")).toBe("Topic 4 not found");
  });

  it("redacts Authorization values, CEA signatures, Anthropic keys and secret query values", () => {
    const out = sanitizeForAlert(
      [
        "Authorization: Bearer abc.def.ghi",
        "CEA algorithm=HmacSHA256, access-key=AK123, signed-date=261127T000000Z, signature=deadbeef",
        "sk-ant-api03-AbCdEf_123-xyz",
        "https://x.invalid/?token=t0k3n&secret=s3cr3t&limit=5",
      ].join("\n"),
    );
    for (const secret of ["abc.def.ghi", "AK123", "deadbeef", "AbCdEf", "t0k3n", "s3cr3t"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("limit=5");
    expect(out).toContain("[redacted]");
  });

  it("redacts every occurrence of extra secrets", () => {
    const out = sanitizeForAlert(`a ${TOKEN} b ${TOKEN} c`, [TOKEN]);
    expect(out).not.toContain(TOKEN);
    expect(out).toBe("a [redacted] b [redacted] c");
  });

  it("ignores empty extra secrets", () => {
    expect(sanitizeForAlert("hello", ["", undefined as unknown as string])).toBe("hello");
  });
});

describe("@repo/alerts exports", () => {
  it("exports createAlerter and sanitizeForAlert", () => {
    expect(Object.keys(alerts).sort()).toEqual(["createAlerter", "sanitizeForAlert"]);
  });
});
