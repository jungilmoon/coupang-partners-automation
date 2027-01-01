// Step 12: Workers AI clients for QA (Whisper transcript, vision check of product photos) and
// 16 kHz resampling. Fake fetch only; calls are recorded in api_usage before they are sent.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { and, count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildWav, parseWav } from "../voice/wav";
import { answersLogo, isUnsuitable } from "@repo/content";
import { QA_DAILY_LIMITS, createQaClients, createWorkersAiQa, isWorkersAiQuotaError, resampleTo16k } from "./workers-ai";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
const NOW = new Date("2026-12-18T03:00:00Z");
const TOKEN = "cf-ai-test-token-123456";

describe("QA clients on Workers AI", () => {
  let db: Awaited<ReturnType<typeof makeDb>>;
  const makeDb = async () => {
    const d = drizzle({ client: new PGlite(), schema });
    await migrate(d, { migrationsFolder });
    return d;
  };
  beforeEach(async () => {
    db = await makeDb();
  });
  const uses = async (endpoint: string) =>
    Number((await db.select({ n: count() }).from(schema.apiUsage).where(and(eq(schema.apiUsage.provider, "cf-ai"), eq(schema.apiUsage.endpoint, endpoint))))[0]!.n);

  it("transcribes Korean narration with Whisper, sending 16 kHz audio with the token in a header", async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => Response.json({ success: true, result: { text: "먼저 코멧 위생장갑은 좋아요." } }));
    const qa = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    const wav24 = buildWav(Buffer.alloc(24000 * 2), 24000);
    expect(await qa.transcribe(wav24, "코멧 위생장갑, 레디홈 케이스형")).toBe("먼저 코멧 위생장갑은 좋아요.");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toMatch(/\/ai\/run\/@cf\/openai\/whisper-large-v3-turbo$/);
    expect(url).not.toContain(TOKEN);
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(String(init?.body));
    expect(body.language).toBe("ko");
    expect(body.initial_prompt).toBe("코멧 위생장갑, 레디홈 케이스형");
    expect(parseWav(Buffer.from(body.audio, "base64")).sampleRate).toBe(16000);
    expect(await uses("whisper")).toBe(1);
  });

  it("asks the vision model to read the text in a product photo", async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => Response.json({ success: true, result: { response: "FOOD GLOVES\n500매" } }));
    const qa = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    expect(await qa.readPhotoText(Buffer.from([0xff, 0xd8, 0xff]))).toBe("FOOD GLOVES\n500매");
    const body = JSON.parse(String(fetch.mock.calls[0]![1]?.body));
    expect(fetch.mock.calls[0]![0]).toMatch(/llama-3\.2-11b-vision-instruct$/);
    expect(body.image).toEqual([0xff, 0xd8, 0xff]);
    expect(await uses("llama-vision")).toBe(1);
    const none = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch: async () => Response.json({ result: { response: "NONE" } }), now: () => NOW });
    expect(await none.readPhotoText(Buffer.from([1]))).toBe("");
  });

  it("asks for the logo alone when the description forgot it, and only then", async () => {
    const answers = (list: string[]) => vi.fn(async (_u: string, _i?: RequestInit) => Response.json({ result: { response: list.shift() } }));
    const look = async (fetch: ReturnType<typeof answers>) => createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW }).describePicture(Buffer.from([1]));
    const forgot = answers(["A gloved hand scrapes ice from a windshield.", "Logo: none."]);
    const seen = await look(forgot);
    expect(answersLogo(seen)).toBe(true);
    expect(isUnsuitable(seen)).toBe(false);
    expect(await uses("footage-check")).toBe(2);
    expect(isUnsuitable(await look(answers(["An old gas pump.", "Logo: Shell."])))).toBe(true);
    // Still no answer: the caller refuses the picture.
    expect(answersLogo(await look(answers(["A car.", "I cannot tell."])))).toBe(false);
    // A brand named in the description is never cleared by a later "none".
    for (const first of ["A Shell sign above a pump.", "An empty road. * The car has an Opel badge."]) {
      const named = answers([first, "Logo: none"]);
      expect(answersLogo(await look(named))).toBe(false);
      expect(named).toHaveBeenCalledTimes(1);
    }
    expect(isUnsuitable("Toyota car on a road.")).toBe(true);
    const plain = answers(["The image shows a car.\n\n*   The windshield is covered in frost.\n    *   It has a wiper. The SUV is parked.", "Logo: none"]);
    expect(answersLogo(await look(plain))).toBe(true);
    for (const first of ["Empty.\nLogo: none\nA table.", "A child at a window."]) {
      const once = answers([first]);
      expect(await look(once)).toBe(first);
      expect(once).toHaveBeenCalledTimes(1);
    }
  });

  it("explains the one-time Meta license step and other errors without the token", async () => {
    const fetch = async () => Response.json({ success: false, errors: [{ code: 5016, message: `Prior to using this model, you must submit the prompt 'agree' ${TOKEN}` }] }, { status: 403 });
    const qa = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    const err = await qa.readPhotoText(Buffer.from([1])).catch((e: Error) => e);
    expect(String((err as Error).message)).toMatch(/라이선스|agree/);
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it("marks the free daily allocation being used up (HTTP 429) as a quota error with a Korean reason", async () => {
    const fetch = async () =>
      Response.json({ success: false, errors: [{ code: 4006, message: "you have used up your daily free allocation of 10,000 neurons" }] }, { status: 429 });
    const qa = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    const err = (await qa.transcribe(buildWav(Buffer.alloc(3200), 16000)).catch((e: Error) => e)) as Error;
    expect(isWorkersAiQuotaError(err)).toBe(true);
    expect(err.message).toMatch(/무료 한도.*24시간/);
    expect(isWorkersAiQuotaError(new Error("x"))).toBe(false);
  });

  it("stops at the daily caps", async () => {
    for (let i = 0; i < QA_DAILY_LIMITS.whisper; i++) await db.insert(schema.apiUsage).values({ provider: "cf-ai", endpoint: "whisper", status: "sent", calledAt: NOW });
    const fetch = vi.fn(async () => Response.json({ result: { text: "x" } }));
    const qa = createWorkersAiQa({ accountId: "a".repeat(32), token: TOKEN, db, fetch, now: () => NOW });
    await expect(qa.transcribe(buildWav(Buffer.alloc(320), 16000))).rejects.toThrow(/limit/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("resamples 24 kHz narration to 16 kHz", () => {
    const pcm = Buffer.alloc(24000 * 2);
    for (let i = 0; i < 24000; i++) pcm.writeInt16LE(Math.round(1000 * Math.sin(i / 10)), i * 2);
    const out = parseWav(resampleTo16k(buildWav(pcm, 24000)));
    expect(out.sampleRate).toBe(16000);
    expect(out.data.length).toBe(16000 * 2);
  });

  it("production needs R2; without the AI token the AI checks are simply skipped", () => {
    const r2 = { R2_ACCOUNT_ID: "a".repeat(32), R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" };
    expect(() => createQaClients(db, { NODE_ENV: "production" })).toThrow(/R2/);
    expect(createQaClients(db, { NODE_ENV: "production", ...r2 }).ai).toBeNull();
    expect(createQaClients(db, { NODE_ENV: "production", ...r2, CLOUDFLARE_AI_TOKEN: "t" }).ai).not.toBeNull();
    expect(createQaClients(db, {}).ai).toBeNull();
  });
});
