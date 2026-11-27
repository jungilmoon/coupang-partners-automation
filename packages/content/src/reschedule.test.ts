// Step 7: moving a scheduled post to another time (admin "예약 변경").
import { PGlite } from "@electric-sql/pglite";
import { schema, type PostStatus } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import * as contentIndex from "./index";
import { ReviewError, reschedulePost } from "./review";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const NOW = new Date("2026-11-27T00:00:00Z"); // 09:00 KST
const SLOT_1128 = new Date("2026-11-28T01:00:00Z"); // 10:00 KST 11-28
const EARBUDS_SLUG = "wireless-earbuds-guide";
const CAMPING_SLUG = "winter-camping-guide"; // in_review in the seed

async function postBySlug(db: TestDb, slug: string) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
  return post!;
}

async function setDailyLimit(db: TestDb, limit: number) {
  await db
    .insert(schema.settings)
    .values({ id: 1, dailyPublishLimit: limit })
    .onConflictDoUpdate({ target: schema.settings.id, set: { dailyPublishLimit: limit } });
}

let n = 0;
async function insertSlotPost(db: TestDb, values: { status: PostStatus; scheduledAt?: Date | null; publishedAt?: Date | null }) {
  n += 1;
  await db.insert(schema.posts).values({
    type: "guide",
    slug: `resched-slot-${n}`,
    title: `슬롯 ${n}`,
    bodyJson: {},
    status: values.status,
    scheduledAt: values.scheduledAt ?? null,
    publishedAt: values.publishedAt ?? null,
    priceBasisDate: "2026-11-25",
  });
}

describe("reschedulePost", () => {
  let db: TestDb;
  let postId: number;

  beforeAll(async () => {
    db = await createTestDb();
  });

  beforeEach(async () => {
    await seed(db);
    await setDailyLimit(db, 3);
    const post = await postBySlug(db, EARBUDS_SLUG);
    postId = post.id;
    await db
      .update(schema.posts)
      .set({ status: "scheduled", scheduledAt: SLOT_1128, reviewedBy: "e", reviewedAt: NOW })
      .where(eq(schema.posts.id, postId));
  });

  it("is exported from the package entry point", () => {
    expect(typeof (contentIndex as Record<string, unknown>).reschedulePost).toBe("function");
  });

  it("moves a scheduled post to a new future time and keeps it scheduled", async () => {
    const at = new Date("2026-11-29T03:00:00Z");
    await reschedulePost(db, postId, at, { now: NOW });
    const post = await postBySlug(db, EARBUDS_SLUG);
    expect(post.status).toBe("scheduled");
    expect(post.scheduledAt?.toISOString()).toBe(at.toISOString());
  });

  it("rejects a post that is not scheduled", async () => {
    const camping = await postBySlug(db, CAMPING_SLUG);
    await expect(reschedulePost(db, camping.id, new Date("2026-11-29T03:00:00Z"), { now: NOW })).rejects.toBeInstanceOf(
      ReviewError,
    );
    expect((await postBySlug(db, CAMPING_SLUG)).scheduledAt).toBeNull();
  });

  it("rejects a missing post", async () => {
    await expect(reschedulePost(db, 999_999, new Date("2026-11-29T03:00:00Z"), { now: NOW })).rejects.toBeInstanceOf(
      ReviewError,
    );
  });

  it("rejects a time in the past or exactly now", async () => {
    await expect(reschedulePost(db, postId, new Date(NOW.getTime() - 60_000), { now: NOW })).rejects.toBeInstanceOf(
      ReviewError,
    );
    await expect(reschedulePost(db, postId, NOW, { now: NOW })).rejects.toBeInstanceOf(ReviewError);
    expect((await postBySlug(db, EARBUDS_SLUG)).scheduledAt?.toISOString()).toBe(SLOT_1128.toISOString());
  });

  it("rejects a KST day that already has daily_publish_limit other scheduled posts", async () => {
    await setDailyLimit(db, 1);
    await insertSlotPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-29T01:00:00Z") });
    await expect(reschedulePost(db, postId, new Date("2026-11-29T05:00:00Z"), { now: NOW })).rejects.toBeInstanceOf(
      ReviewError,
    );
    expect((await postBySlug(db, EARBUDS_SLUG)).scheduledAt?.toISOString()).toBe(SLOT_1128.toISOString());
  });

  it("counts published posts of that KST day toward the limit", async () => {
    await setDailyLimit(db, 1);
    // 2026-11-29 00:30 KST
    await insertSlotPost(db, { status: "published", publishedAt: new Date("2026-11-28T15:30:00Z") });
    await expect(reschedulePost(db, postId, new Date("2026-11-29T05:00:00Z"), { now: NOW })).rejects.toBeInstanceOf(
      ReviewError,
    );
  });

  it("uses KST days: 15:30 UTC on the 29th is already the 30th in Seoul", async () => {
    await setDailyLimit(db, 1);
    await insertSlotPost(db, { status: "scheduled", scheduledAt: new Date("2026-11-29T01:00:00Z") });
    const at = new Date("2026-11-29T15:30:00Z"); // 2026-11-30 00:30 KST
    await reschedulePost(db, postId, at, { now: NOW });
    expect((await postBySlug(db, EARBUDS_SLUG)).scheduledAt?.toISOString()).toBe(at.toISOString());
  });

  it("does not count the post itself when moving it within its own day", async () => {
    await setDailyLimit(db, 1);
    const at = new Date("2026-11-28T05:00:00Z"); // same KST day as SLOT_1128
    await reschedulePost(db, postId, at, { now: NOW });
    expect((await postBySlug(db, EARBUDS_SLUG)).scheduledAt?.toISOString()).toBe(at.toISOString());
  });
});
