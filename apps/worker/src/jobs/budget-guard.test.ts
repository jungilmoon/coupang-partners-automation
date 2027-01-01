// Step 15: automatic steps pause when today's usage nears a cap, with one Telegram note a day.
import { AD_SHOTS, AUTOMATION_CAPS } from "@repo/content";
import { schema } from "@repo/db";
import { BACKDROP_DAILY_LIMIT, FOOTAGE_CHECKS, FOOTAGE_DAILY_SEARCHES, PIXABAY_DAILY_PHOTO_SEARCHES, PIXABAY_DAILY_SEARCHES, QA_DAILY_LIMITS, RENDER_DAILY_LIMIT, SCENE_PICTURE_DAILY_LIMIT, SCENE_PICTURE_TRIES } from "@repo/video";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, createSeededDb, type TestDb } from "../test-helpers";
import { automationBudgetPaused } from "./budget-guard";
import { INSTAGRAM_DAILY_POSTS } from "./social-instagram";
import { THREADS_DAILY_POSTS } from "./social-threads";
import { YOUTUBE_DAILY_UPLOADS } from "./social-youtube";

describe("automation budget guard", () => {
  let db: TestDb;
  const notify = vi.fn(async () => {});
  beforeEach(async () => {
    notify.mockClear();
    db = await createSeededDb();
  });

  it("the shared cap table matches the caps the API clients enforce", () => {
    const limit = (key: string) => AUTOMATION_CAPS.find((c) => c.key === key)!.limit;
    expect(limit("render")).toBe(RENDER_DAILY_LIMIT);
    expect(limit("pixabay-search")).toBe(PIXABAY_DAILY_SEARCHES);
    expect(limit("photo-search")).toBe(PIXABAY_DAILY_PHOTO_SEARCHES);
    expect(limit("footage-search")).toBe(FOOTAGE_DAILY_SEARCHES);
    expect(limit("footage-check")).toBe(QA_DAILY_LIMITS["footage-check"]);
    // Four ad videos a day must not trip the 80% pause (it would also stop their uploads).
    expect((4 * AD_SHOTS * 3) / FOOTAGE_DAILY_SEARCHES).toBeLessThan(0.8);
    expect(limit("scene-pictures")).toBe(SCENE_PICTURE_DAILY_LIMIT);
    expect((4 * AD_SHOTS * (2 * FOOTAGE_CHECKS + SCENE_PICTURE_TRIES)) / QA_DAILY_LIMITS["footage-check"]).toBeLessThan(0.8);
    expect((4 * AD_SHOTS * SCENE_PICTURE_TRIES) / SCENE_PICTURE_DAILY_LIMIT).toBeLessThan(0.8);
    expect(limit("backdrops")).toBe(BACKDROP_DAILY_LIMIT);
    expect(limit("whisper")).toBe(QA_DAILY_LIMITS.whisper);
    expect(limit("vision")).toBe(QA_DAILY_LIMITS["llama-vision"]);
    expect(limit("youtube-upload")).toBe(YOUTUBE_DAILY_UPLOADS);
    expect(limit("threads-publish")).toBe(THREADS_DAILY_POSTS);
    expect(limit("instagram-publish")).toBe(INSTAGRAM_DAILY_POSTS);
  });

  it("is not paused under 80%, pauses at 80% and tells the operator once a day", async () => {
    const deps = { db, now: () => NOW, notify };
    expect(await automationBudgetPaused(deps)).toBe(false);
    await db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "github-actions", endpoint: "render", calledAt: NOW, status: "sent" })));
    expect(await automationBudgetPaused(deps)).toBe(true);
    expect(await automationBudgetPaused(deps)).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((notify.mock.calls[0] as unknown[])[0]).toMatch(/자동 처리.*멈/);
    expect((notify.mock.calls[0] as unknown[])[1]).toMatch(/GitHub 렌더링 8\/10/);
  });
});
