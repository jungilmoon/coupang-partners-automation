// Step 15: machine vs human verdicts (agreement rate) and the budget guard for automatic steps.
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import {
  AUTOMATION_CAPS,
  agreementRate,
  automationPaused,
  budgetStatus,
  claimBudgetPauseNotice,
  recordDecision,
  recordDraftDecision,
  recordVideoDecision,
  recordVideoDecisionForPost,
} from "./automation";
import * as contentIndex from "./index";
import { saveVideoScript } from "./videos";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));
// 2026-12-20 12:00 KST.
const NOW = new Date("2026-12-20T03:00:00Z");

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  await seed(db, { now: NOW });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const postBySlug = async (db: TestDb, slug: string) => (await db.select().from(schema.posts).where(eq(schema.posts.slug, slug)))[0]!;

describe("agreement rate (machine vs human)", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("is exported from the package index", () => {
    expect(contentIndex.agreementRate).toBe(agreementRate);
    expect(contentIndex.budgetStatus).toBe(budgetStatus);
  });

  it("keeps one decision per item (the latest wins) and rates the last N", async () => {
    expect(await agreementRate(db, { kind: "draft" })).toEqual({ rate: null, n: 0 });
    await recordDecision(db, { kind: "draft", targetId: 1, autoVerdict: "pass", humanVerdict: "pass", now: NOW });
    await recordDecision(db, { kind: "draft", targetId: 2, autoVerdict: "pass", humanVerdict: "fail", now: NOW });
    await recordDecision(db, { kind: "draft", targetId: 3, autoVerdict: "fail", humanVerdict: "fail", now: NOW });
    await recordDecision(db, { kind: "video", targetId: 1, autoVerdict: "pass", humanVerdict: "fail", now: NOW });
    expect(await agreementRate(db, { kind: "draft" })).toEqual({ rate: 2 / 3, n: 3 });
    // The person changed their mind on #2: still one row for it.
    await recordDecision(db, { kind: "draft", targetId: 2, autoVerdict: "pass", humanVerdict: "pass", now: new Date(NOW.getTime() + 1000) });
    expect(await agreementRate(db, { kind: "draft" })).toEqual({ rate: 1, n: 3 });
    expect(await agreementRate(db, { kind: "draft", last: 1 })).toEqual({ rate: 1, n: 1 });
    expect(await agreementRate(db, { kind: "video" })).toEqual({ rate: 0, n: 1 });
  });

  it("a draft's machine verdict is its checks at that moment", async () => {
    // The seed's draft checks are written for its own clock (price basis 2026-11-25).
    const seedDb = drizzle({ client: new PGlite(), schema });
    await migrate(seedDb, { migrationsFolder });
    await seed(seedDb);
    db = seedDb as unknown as TestDb;
    const AT = new Date("2026-11-27T00:00:00Z");
    const ok = await postBySlug(db, "wireless-earbuds-guide"); // passes every check
    const bad = await postBySlug(db, "winter-camping-guide"); // wrong price sentence
    await recordDraftDecision(db, { postId: ok.id, human: "fail", now: AT });
    await recordDraftDecision(db, { postId: bad.id, human: "fail", now: AT });
    const rows = await db.select().from(schema.automationDecisions);
    expect(rows.find((r) => r.targetId === ok.id)).toMatchObject({ kind: "draft", autoVerdict: "pass", humanVerdict: "fail" });
    expect(rows.find((r) => r.targetId === bad.id)).toMatchObject({ autoVerdict: "fail", humanVerdict: "fail" });
    expect(await recordDraftDecision(db, { postId: 999_999, human: "fail", now: NOW })).toBe(false);
  });

  it("a video's machine verdict is its stored QA verdict; no QA report means nothing to compare", async () => {
    const post = await postBySlug(db, "air-fryer-guide");
    const { videoId } = await saveVideoScript(db, {
      postId: post.id,
      script: { hook: "에어프라이어", scenes: Array.from({ length: 5 }, () => ({ kind: "intro" as const, narration: "말", caption: "자막" })) },
      model: "m",
      now: NOW,
    });
    expect(await recordVideoDecision(db, { videoId, human: "pass", now: NOW })).toBe(false);
    await db.update(schema.videos).set({ qaJson: { report: { verdict: "incomplete" } }, sampleReviewAt: NOW }).where(eq(schema.videos.id, videoId));
    expect(await recordVideoDecision(db, { videoId, human: "pass", now: NOW })).toBe(true);
    expect((await db.select().from(schema.automationDecisions))[0]).toMatchObject({ kind: "video", targetId: videoId, autoVerdict: "fail", humanVerdict: "pass" });
    // A person acted on it: the sample hold is cleared.
    expect((await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.sampleReviewAt).toBeNull();
    // By post (the script button): a rewrite after QA is a human fail.
    await db.update(schema.videos).set({ sampleReviewAt: NOW }).where(eq(schema.videos.id, videoId));
    expect(await recordVideoDecisionForPost(db, { postId: post.id, human: "fail", now: NOW })).toBe(true);
    expect((await db.select().from(schema.automationDecisions))[0]).toMatchObject({ humanVerdict: "fail" });
    // Sent back, a sampled video stays held: the re-rendered one is not auto-uploaded either.
    expect((await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)))[0]!.sampleReviewAt).toEqual(NOW);
    expect(await recordVideoDecisionForPost(db, { postId: 999_999, human: "fail", now: NOW })).toBe(false);
  });
});

describe("budget guard for automatic steps", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  const usage = (provider: string, endpoint: string, n: number, at: Date) =>
    db.insert(schema.apiUsage).values(Array.from({ length: n }, () => ({ provider, endpoint, calledAt: at, status: "sent" })));

  it("lists today's (KST) usage against each cap, and the TTS month", async () => {
    const status = await budgetStatus(db, { now: NOW });
    expect(status.map((s) => s.key)).toEqual(AUTOMATION_CAPS.map((c) => c.key));
    expect(status.every((s) => s.used === 0 && s.ratio === 0)).toBe(true);
    expect(automationPaused(status)).toBe(false);

    // Yesterday 23:59 KST does not count; today 00:00 KST does.
    await usage("github-actions", "render", 5, new Date("2026-12-19T14:59:00Z"));
    await usage("github-actions", "render", 3, new Date("2026-12-19T15:00:00Z"));
    const render = (await budgetStatus(db, { now: NOW })).find((s) => s.key === "render")!;
    expect(render).toMatchObject({ used: 3, limit: 10, ratio: 0.3 });
  });

  it("pauses automation at 80% of any cap", async () => {
    await usage("youtube-upload", "videos.insert", 8, NOW);
    const status = await budgetStatus(db, { now: NOW });
    expect(status.find((s) => s.key === "youtube-upload")).toMatchObject({ used: 8, ratio: 0.8 });
    expect(automationPaused(status)).toBe(true);
  });

  it("counts the TTS month too", async () => {
    await usage("google-tts", "synthesize", 1600, new Date("2026-12-02T03:00:00Z"));
    const month = (await budgetStatus(db, { now: NOW })).find((s) => s.key === "tts-month")!;
    expect(month).toMatchObject({ used: 1600, limit: 2000, ratio: 0.8 });
  });

  it("sends the pause note once per KST day", async () => {
    expect(await claimBudgetPauseNotice(db, { now: NOW })).toBe(true);
    expect(await claimBudgetPauseNotice(db, { now: new Date(NOW.getTime() + 3600_000) })).toBe(false);
    expect(await claimBudgetPauseNotice(db, { now: new Date("2026-12-20T15:00:00Z") })).toBe(true); // next KST day
  });
});
