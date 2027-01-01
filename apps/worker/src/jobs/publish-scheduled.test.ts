// Every 30 minutes: publish due scheduled posts after re-running the checks and the daily limit.
import {
  GuideDraftSchema,
  buildUserMessage,
  getPublishedPost,
  listForSitemap,
  loadDraftInput,
  saveDraft,
} from "@repo/content";
import { schema } from "@repo/db";
import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSeededDb,
  fakeLlm,
  makeDeps,
  postById,
  postBySlug,
  productIdsOfPost,
  schedulePost,
  setDailyLimit,
  type TestDb,
} from "../test-helpers";
import { runPublishScheduled } from "./index";

const SLOT = new Date("2026-11-27T01:00:00Z"); // 2026-11-27 10:00 KST
const AFTER_SLOT = new Date("2026-11-27T01:01:00Z");
const EARBUDS = "wireless-earbuds-guide"; // seed draft that passes every check

/** A second post that passes every check (dehumidifier topic, living products). */
async function insertSecondPassingPost(db: TestDb): Promise<number> {
  const input = await loadDraftInput(db, 4);
  const raw = await fakeLlm().complete({ system: "", user: buildUserMessage(input), schema: GuideDraftSchema });
  const draft = GuideDraftSchema.parse(raw);
  const { postId } = await saveDraft(db, { draft, input, model: "fake-llm", promptVersion: 1, slug: "dehumidifier-guide" });
  return postId;
}

async function updateSettingsRow(db: TestDb, v: Partial<typeof schema.settings.$inferInsert>) {
  await db.insert(schema.settings).values({ id: 1, ...v }).onConflictDoUpdate({ target: schema.settings.id, set: v });
}

describe("runPublishScheduled", () => {
  let db: TestDb;
  let earbudsId: number;

  beforeEach(async () => {
    db = await createSeededDb();
    earbudsId = (await postBySlug(db, EARBUDS)).id;
  });

  it("publishes a due post that still passes every check", async () => {
    await schedulePost(db, earbudsId, SLOT);
    const deps = makeDeps(db, { now: AFTER_SLOT });

    const detail = await runPublishScheduled(deps);

    expect(detail).toEqual({ published: 1, flagged: 0, skipped: 0 });
    const post = await postById(db, earbudsId);
    expect(post.status).toBe("published");
    expect(post.publishedAt?.toISOString()).toBe(AFTER_SLOT.toISOString());
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  it("makes the post visible to the reader site and the sitemap", async () => {
    await schedulePost(db, earbudsId, SLOT);
    await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));
    expect(await getPublishedPost(db, { slug: EARBUDS, type: "guide" })).not.toBeNull();
    expect((await listForSitemap(db)).map((e) => e.path)).toContain(`/guide/${EARBUDS}`);
  });

  it("leaves a post scheduled in the future untouched and does not revalidate", async () => {
    await schedulePost(db, earbudsId, SLOT);
    const deps = makeDeps(db, { now: new Date("2026-11-27T00:59:00Z") });
    const detail = await runPublishScheduled(deps);
    expect(detail).toEqual({ published: 0, flagged: 0, skipped: 0 });
    const post = await postById(db, earbudsId);
    expect(post.status).toBe("scheduled");
    expect(post.publishedAt).toBeNull();
    expect(deps.revalidate).not.toHaveBeenCalled();
  });

  it("publishes a post exactly at its scheduled time", async () => {
    await schedulePost(db, earbudsId, SLOT);
    const detail = await runPublishScheduled(makeDeps(db, { now: SLOT }));
    expect(detail.published).toBe(1);
  });

  it("moves a due post that now fails a check to needs_update and clears scheduled_at", async () => {
    await schedulePost(db, earbudsId, SLOT);
    // A product went out of stock after approval: the price_basis check fails.
    const [first] = await productIdsOfPost(db, earbudsId);
    await db.update(schema.products).set({ isAvailable: false }).where(eq(schema.products.id, first!));
    const deps = makeDeps(db, { now: AFTER_SLOT });

    const detail = await runPublishScheduled(deps);

    expect(detail).toEqual({ published: 0, flagged: 1, skipped: 0 });
    const post = await postById(db, earbudsId);
    expect(post.status).toBe("needs_update");
    expect(post.scheduledAt).toBeNull();
    expect(post.publishedAt).toBeNull();
    expect(await getPublishedPost(db, { slug: EARBUDS, type: "guide" })).toBeNull();
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  it("flags a post whose basis date became older than 7 days", async () => {
    await schedulePost(db, earbudsId, new Date("2026-12-03T01:00:00Z"));
    // Seed basis date 2026-11-25; on 2026-12-03 it is 8 days old.
    const detail = await runPublishScheduled(makeDeps(db, { now: new Date("2026-12-03T01:01:00Z") }));
    expect(detail.flagged).toBe(1);
    expect((await postById(db, earbudsId)).status).toBe("needs_update");
  });

  it("skips a due post when today's (KST) daily publish limit is already reached", async () => {
    await setDailyLimit(db, 1);
    // Already published today: 2026-11-27 00:30 KST.
    await db.insert(schema.posts).values({
      type: "guide",
      slug: "already-published-today",
      title: "오늘 이미 발행",
      bodyJson: {},
      status: "published",
      publishedAt: new Date("2026-11-26T15:30:00Z"),
      priceBasisDate: "2026-11-25",
    });
    await schedulePost(db, earbudsId, SLOT);
    const deps = makeDeps(db, { now: AFTER_SLOT });

    const detail = await runPublishScheduled(deps);

    expect(detail).toEqual({ published: 0, flagged: 0, skipped: 1 });
    const post = await postById(db, earbudsId);
    expect(post.status).toBe("scheduled");
    expect(post.scheduledAt?.toISOString()).toBe(SLOT.toISOString());
    expect(deps.revalidate).not.toHaveBeenCalled();
  });

  it("still counts a post published today after it was unpublished (no freeing slots by unpublishing)", async () => {
    await setDailyLimit(db, 1);
    // Published today at 00:30 KST, then taken down: it was still one of today's publications.
    await db.insert(schema.posts).values({
      type: "guide",
      slug: "published-then-unpublished",
      title: "오늘 발행 후 비공개",
      bodyJson: {},
      status: "unpublished",
      publishedAt: new Date("2026-11-26T15:30:00Z"),
      priceBasisDate: "2026-11-25",
    });
    await schedulePost(db, earbudsId, SLOT);

    const detail = await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));

    expect(detail).toEqual({ published: 0, flagged: 0, skipped: 1 });
    expect((await postById(db, earbudsId)).status).toBe("scheduled");
  });

  it("does not count yesterday's (KST) publications toward today's limit", async () => {
    await setDailyLimit(db, 1);
    // 2026-11-26 23:59 KST
    await db.insert(schema.posts).values({
      type: "guide",
      slug: "published-yesterday",
      title: "어제 발행",
      bodyJson: {},
      status: "published",
      publishedAt: new Date("2026-11-26T14:59:00Z"),
      priceBasisDate: "2026-11-25",
    });
    await schedulePost(db, earbudsId, SLOT);
    const detail = await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));
    expect(detail.published).toBe(1);
  });

  it("publishes oldest first and stops at the limit within one run", async () => {
    await setDailyLimit(db, 1);
    const second = await insertSecondPassingPost(db);
    await schedulePost(db, second, new Date("2026-11-27T00:30:00Z")); // older
    await schedulePost(db, earbudsId, SLOT);

    const detail = await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));

    expect(detail).toEqual({ published: 1, flagged: 0, skipped: 1 });
    expect((await postById(db, second)).status).toBe("published");
    expect((await postById(db, earbudsId)).status).toBe("scheduled");
  });

  it("publishes several due posts when the limit allows", async () => {
    await setDailyLimit(db, 3);
    const second = await insertSecondPassingPost(db);
    await schedulePost(db, second, new Date("2026-11-27T00:30:00Z"));
    await schedulePost(db, earbudsId, SLOT);
    const deps = makeDeps(db, { now: AFTER_SLOT });

    const detail = await runPublishScheduled(deps);

    expect(detail).toEqual({ published: 2, flagged: 0, skipped: 0 });
    const rows = await db.select().from(schema.posts).where(inArray(schema.posts.id, [second, earbudsId]));
    expect(rows.every((r) => r.status === "published")).toBe(true);
    expect(deps.revalidate).toHaveBeenCalledTimes(1);
  });

  it("republishes a post over the daily limit, keeps its first date and its video, and leaves the slot to new posts", async () => {
    await setDailyLimit(db, 1);
    await updateSettingsRow(db, { videoAutoCreate: true });
    const first = new Date("2026-11-20T01:00:00Z");
    const freshId = await insertSecondPassingPost(db);
    await schedulePost(db, earbudsId, SLOT);
    await schedulePost(db, freshId, SLOT);
    await db.update(schema.posts).set({ publishedAt: first }).where(eq(schema.posts.id, earbudsId));
    await db.insert(schema.videos).values({ postId: earbudsId, code: "YQW", status: "distributed", scriptJson: {} });
    const enqueueVideo = vi.fn(async () => undefined);

    const detail = await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), enqueueVideo });

    expect(detail).toMatchObject({ published: 2, skipped: 0, videosQueued: 1 });
    expect(await postById(db, earbudsId)).toMatchObject({ status: "published", publishedAt: first });
    expect(await postById(db, freshId)).toMatchObject({ status: "published", publishedAt: AFTER_SLOT });
    expect(enqueueVideo.mock.calls).toEqual([["generate-video-script", { postId: freshId, daily: true }]]);
  });

  it("makes no video for a republished post, even when it has none (2027-01-02)", async () => {
    await updateSettingsRow(db, { videoAutoCreate: true });
    await schedulePost(db, earbudsId, SLOT);
    await db.update(schema.posts).set({ publishedAt: new Date("2026-11-20T01:00:00Z") }).where(eq(schema.posts.id, earbudsId));
    const enqueueVideo = vi.fn(async () => undefined);
    expect(await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), enqueueVideo })).toMatchObject({ published: 1, videosQueued: 0 });
    expect(enqueueVideo).not.toHaveBeenCalled();
    expect(await db.select().from(schema.videoTasks)).toEqual([]);
  });

  it("never publishes posts that are not scheduled", async () => {
    // in_review and draft posts with a past scheduled_at must stay as they are.
    const camping = await postBySlug(db, "winter-camping-guide");
    await db.update(schema.posts).set({ scheduledAt: SLOT }).where(eq(schema.posts.id, camping.id));
    await db.update(schema.posts).set({ scheduledAt: SLOT }).where(eq(schema.posts.id, earbudsId));
    const detail = await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));
    expect(detail).toEqual({ published: 0, flagged: 0, skipped: 0 });
    expect((await postById(db, camping.id)).status).toBe("in_review");
    expect((await postById(db, earbudsId)).status).toBe("draft");
  });

  it("does nothing and does not revalidate when nothing is scheduled", async () => {
    const deps = makeDeps(db, { now: AFTER_SLOT });
    expect(await runPublishScheduled(deps)).toEqual({ published: 0, flagged: 0, skipped: 0 });
    expect(deps.revalidate).not.toHaveBeenCalled();
  });
});
