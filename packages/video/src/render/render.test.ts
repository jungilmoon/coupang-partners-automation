// Step 11-3b: starting the GitHub Actions render and the clients the worker builds. Fake fetch only.
import { describe, expect, it, vi } from "vitest";
import { GithubDispatchError, createGithubDispatcher, createRenderClients } from "./github";

const TOKEN = "github_pat_test_123456789";

describe("GitHub workflow dispatch", () => {
  it("POSTs the inputs to render.yml on main with the token in a header", async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => new Response(null, { status: 204 }));
    const gh = createGithubDispatcher({ token: TOKEN, repo: "owner/repo", fetch });
    await gh.dispatch({ code: "K7P", render_id: "r1" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/repos/owner/repo/actions/workflows/render.yml/dispatches");
    expect(url).not.toContain(TOKEN);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body))).toEqual({ ref: "main", inputs: { code: "K7P", render_id: "r1" } });
  });

  it("accepts 200 (newer API returns the run) and throws a typed error without the token otherwise", async () => {
    const ok200 = createGithubDispatcher({ token: TOKEN, repo: "o/r", fetch: async () => new Response("{}", { status: 200 }) });
    await expect(ok200.dispatch({ code: "K7P", render_id: "r1" })).resolves.toBeUndefined();
    const bad = createGithubDispatcher({
      token: TOKEN,
      repo: "o/r",
      fetch: async () => new Response(JSON.stringify({ message: `Bad credentials ${TOKEN}` }), { status: 401 }),
    });
    const err = await bad.dispatch({ code: "K7P", render_id: "r1" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubDispatchError);
    expect((err as GithubDispatchError).status).toBe(401);
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it("rejects a malformed repo name", () => {
    expect(() => createGithubDispatcher({ token: TOKEN, repo: "../x" })).toThrow();
  });
});

describe("render clients from the environment", () => {
  const full = {
    R2_ACCOUNT_ID: "a".repeat(32),
    R2_ACCESS_KEY_ID: "k",
    R2_SECRET_ACCESS_KEY: "s",
    R2_BUCKET: "b",
    GITHUB_RENDER_TOKEN: TOKEN,
  };
  const db = {} as never;

  it("production needs R2 and the GitHub token; the AI token is optional", () => {
    expect(() => createRenderClients(db, { NODE_ENV: "production" })).toThrow(/GITHUB_RENDER_TOKEN/);
    expect(() => createRenderClients(db, { NODE_ENV: "production", ...full, GITHUB_RENDER_TOKEN: "" })).toThrow(/GITHUB_RENDER_TOKEN/);
    const c = createRenderClients(db, { NODE_ENV: "production", ...full });
    expect(c.mock).toBe(false);
    expect(c.images).toBeNull();
    expect(createRenderClients(db, { NODE_ENV: "production", ...full, CLOUDFLARE_AI_TOKEN: "t" }).images).not.toBeNull();
  });

  it("development without keys gets memory storage and a dispatcher that only records", async () => {
    const c = createRenderClients(db, {});
    expect(c.mock).toBe(true);
    await c.dispatcher.dispatch({ code: "K7P", render_id: "r1" });
    expect(c.images).toBeNull();
  });
});
