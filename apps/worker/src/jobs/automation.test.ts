// Step 12d: the two operator switches. Drafts are approved through approveDraft before every
// scheduled-publish run and after drafting; a publication starts the video chain
// (script → voice → render; the render callback then queues QA).
import { setAutomation, schema } from "@repo/db";
import { createMemoryStorage, silence, type Tts } from "@repo/video";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runVideoJob } from "../runner";
import { createMockLlm } from "../llm";
import { createSeededDb, makeDeps, postById, postBySlug, schedulePost, withProductPhotos, type TestDb } from "../test-helpers";
import { runPublishScheduled } from "./index";

const SLOT = new Date("2026-11-27T01:00:00Z"); // 10:00 KST
const AFTER_SLOT = new Date("2026-11-27T01:01:00Z");
const NEXT_SLOT = new Date("2026-11-28T01:00:00Z");
const EARBUDS = "wireless-earbuds-guide"; // seed draft that passes every check

describe("draft auto-approval switch", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("is off by default: the scheduled-publish run approves nothing", async () => {
    const detail = await runPublishScheduled(makeDeps(db, { now: AFTER_SLOT }));
    expect(detail).toEqual({ published: 0, flagged: 0, skipped: 0 });
    expect((await postBySlug(db, EARBUDS)).status).toBe("draft");
  });

  it("when on, approves passing drafts into the next free 10:00 slot and tells the operator", async () => {
    await setAutomation(db, { draftAutoApprove: true });
    const notify = vi.fn(async () => {});
    const detail = await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), notify });
    expect(detail).toMatchObject({ published: 0, autoApproved: 1 });
    const post = await postBySlug(db, EARBUDS);
    expect(post).toMatchObject({ status: "scheduled", reviewedBy: "자동 승인" });
    expect(post.scheduledAt?.toISOString()).toBe(NEXT_SLOT.toISOString());
    expect(notify).toHaveBeenCalledTimes(1);
    expect(String((notify.mock.calls[0] as unknown[])[1])).toContain(post.title);
  });
});

describe("video auto-creation switch", () => {
  let db: TestDb;
  let earbudsId: number;
  beforeEach(async () => {
    db = await createSeededDb();
    earbudsId = (await postBySlug(db, EARBUDS)).id;
    await schedulePost(db, earbudsId, SLOT);
  });

  it("is off by default: publishing queues no video", async () => {
    const enqueueVideo = vi.fn(async () => {});
    await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), enqueueVideo });
    expect((await postById(db, earbudsId)).status).toBe("published");
    expect(enqueueVideo).not.toHaveBeenCalled();
  });

  it("when on, a publication queues the video script for that post", async () => {
    await setAutomation(db, { videoAutoCreate: true });
    const enqueueVideo = vi.fn(async () => {});
    const detail = await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), enqueueVideo });
    expect(detail).toMatchObject({ published: 1, videosQueued: 1 });
    expect(enqueueVideo).toHaveBeenCalledWith("generate-video-script", { postId: earbudsId, daily: true });
  });

  it("when on, a finished script queues the voice and a finished voice queues the render", async () => {
    await setAutomation(db, { videoAutoCreate: true });
    const airFryer = (await postBySlug(db, "air-fryer-guide")).id;
    const enqueueVideo = vi.fn(async (_name: string, _payload: { videoId?: number; postId?: number; socialPostId?: number }) => {});
    const tts: Tts = { voice: "ko-KR-Chirp3-HD-Orus", sampleRate: 24_000, synthesize: async () => silence(2000, 24_000) };
    const base = { ...makeDeps(db), llm: createMockLlm(), fetch: await withProductPhotos(db, airFryer), enqueueVideo, voice: () => ({ tts, storage: createMemoryStorage() }) };

    const script = await runVideoJob({ name: "generate-video-script", payload: { postId: airFryer, trigger: "manual" }, attempt: 1 }, base);
    expect(enqueueVideo).toHaveBeenLastCalledWith("generate-video-voice", { videoId: script.videoId });
    await runVideoJob({ name: "generate-video-voice", payload: { videoId: script.videoId!, trigger: "manual" }, attempt: 1 }, base);
    expect(enqueueVideo).toHaveBeenLastCalledWith("render-video", { videoId: script.videoId });
    expect(enqueueVideo).toHaveBeenCalledTimes(2);
  });

  it("when off, a finished script stops there (manual steps as before)", async () => {
    const airFryer = (await postBySlug(db, "air-fryer-guide")).id;
    const enqueueVideo = vi.fn(async () => {});
    await runVideoJob({ name: "generate-video-script", payload: { postId: airFryer, trigger: "manual" }, attempt: 1 }, { ...makeDeps(db), llm: createMockLlm(), fetch: await withProductPhotos(db, airFryer), enqueueVideo });
    expect(enqueueVideo).not.toHaveBeenCalled();
    const [video] = await db.select().from(schema.videos).where(eq(schema.videos.postId, airFryer));
    expect(video?.status).toBe("script");
  });
});

describe("budget guard on the automatic steps (step 15)", () => {
  let db: TestDb;
  const nearCap = () =>
    db.insert(schema.apiUsage).values(Array.from({ length: 8 }, () => ({ provider: "github-actions", endpoint: "render", calledAt: AFTER_SLOT, status: "sent" })));
  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("auto-approval, the publish-time video queue and the next chain step all wait while a cap is near", async () => {
    await setAutomation(db, { draftAutoApprove: true, videoAutoCreate: true });
    const earbudsId = (await postBySlug(db, EARBUDS)).id;
    await schedulePost(db, (await postBySlug(db, "air-fryer-guide")).id, SLOT);
    await nearCap();
    const enqueueVideo = vi.fn(async (_name: string, _payload: { videoId?: number; postId?: number; socialPostId?: number }) => {});
    const notify = vi.fn(async () => {});
    const detail = await runPublishScheduled({ ...makeDeps(db, { now: AFTER_SLOT }), enqueueVideo, notify });
    expect(detail).toMatchObject({ published: 1, videosQueued: 0 });
    expect(detail).not.toHaveProperty("autoApproved");
    expect((await postById(db, earbudsId)).status).toBe("draft");
    expect(enqueueVideo).not.toHaveBeenCalled();
    // One note for the day, however many steps were skipped.
    expect(notify.mock.calls.filter((c) => String((c as unknown[])[0]).includes("멈췄"))).toHaveLength(1);

    const airFryer = (await postBySlug(db, "air-fryer-guide")).id;
    const script = await runVideoJob(
      { name: "generate-video-script", payload: { postId: airFryer, trigger: "manual" }, attempt: 1 },
      { ...makeDeps(db, { now: AFTER_SLOT }), llm: createMockLlm(), fetch: await withProductPhotos(db, airFryer), enqueueVideo, notify },
    );
    expect(script.videoId).toBeTypeOf("number");
    expect(enqueueVideo).not.toHaveBeenCalled();
  });
});
