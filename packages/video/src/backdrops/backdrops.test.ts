// Step 11-3: AI mood backgrounds with Cloudflare Workers AI (free tier). Fake fetch only.
import { PGlite } from "@electric-sql/pglite";
import { backdropPrompt } from "@repo/content";
import { schema } from "@repo/db";
import { and, count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DailyLimitError } from "../references/usage";
import { BACKDROP_DAILY_LIMIT, WorkersAiError, createWorkersAiImages, generateBackdrops } from "./workers-ai";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-12-18T03:00:00Z");
const TOKEN = "cf-ai-test-token-123456";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const KITCHEN = backdropPrompt("hand", 0);
const DESK = backdropPrompt("list-checks", 0);
const ok = () => new Response(JSON.stringify({ success: true, result: { image: JPEG.toString("base64") } }), { status: 200 });

describe("Workers AI images", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });
  const uses = async () =>
    Number((await db.select({ n: count() }).from(schema.apiUsage).where(and(eq(schema.apiUsage.provider, "cf-ai"))))[0]!.n);

  it("calls FLUX.1 schnell with the token in a header and returns the JPEG", async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => ok());
    const ai = createWorkersAiImages({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    expect(Buffer.compare(await ai.generate(KITCHEN), JPEG)).toBe(0);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/ai/run/@cf/black-forest-labs/flux-1-schnell`);
    expect(url).not.toContain(TOKEN);
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init!.body))).toEqual({ prompt: KITCHEN, steps: 4 });
    expect(await uses()).toBe(1);
  });

  it("records the call before sending it and stops at the daily cap without calling", async () => {
    await db.insert(schema.apiUsage).values(
      Array.from({ length: BACKDROP_DAILY_LIMIT }, () => ({ provider: "cf-ai", endpoint: "flux-1-schnell", status: "sent", calledAt: NOW })),
    );
    const fetch = vi.fn(async () => ok());
    const ai = createWorkersAiImages({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    await expect(ai.generate(KITCHEN)).rejects.toThrow(DailyLimitError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("turns an API error into WorkersAiError without the token", async () => {
    const fetch = async () => new Response(JSON.stringify({ success: false, errors: [{ message: `bad token ${TOKEN}` }] }), { status: 401 });
    const ai = createWorkersAiImages({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    const err = await ai.generate(KITCHEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkersAiError);
    expect((err as WorkersAiError).status).toBe(401);
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it("refuses any prompt that is not one of the fixed ones, before recording or sending", async () => {
    const fetch = vi.fn(async () => ok());
    const ai = createWorkersAiImages({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    await expect(ai.generate("Cinematic photo of BrandX gloves, no products")).rejects.toThrow(/fixed/);
    expect(fetch).not.toHaveBeenCalled();
    expect(await uses()).toBe(0);
  });

  it("generates one image per distinct prompt and maps them back to scenes", async () => {
    const fetch = vi.fn(async () => ok());
    const ai = createWorkersAiImages({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    const out = await generateBackdrops(ai, [KITCHEN, DESK, KITCHEN]);
    expect(out).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(out[0]).toBe(out[2]);
  });
});
