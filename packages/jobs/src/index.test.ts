import { describe, expect, it } from "vitest";
import {
  COUPANG_JOBS,
  JOB_NAMES,
  JOB_OPTIONS,
  JOB_SCHEDULES,
  JOB_TIMEZONE,
  JobPayloadSchema,
  enqueueJob,
  parseJobPayload,
  queueFor,
  REFERENCE_JOB_LABELS,
  REFERENCE_JOB_NAMES,
  REFERENCE_JOB_OPTIONS,
  REFERENCE_QUEUE,
  enqueueReferenceJob,
  parseReferenceJobPayload,
  VIDEO_JOB_LABELS,
  VIDEO_JOB_NAMES,
  VIDEO_JOB_OPTIONS,
  VIDEO_QUEUE,
  VideoJobPayloadSchema,
  enqueueVideoJob,
  isVideoJobName,
  parseVideoJobPayload,
  type JobName,
  type ReferenceJobName,
  type VideoJobName,
} from "./index";

// docs/plan.md "배치 작업" (KST)
const EXPECTED_CRON: Record<JobName, string> = {
  "price-check": "0 3 * * *",
  goldbox: "40 7 * * *",
  "topic-suggest": "0 8 * * *",
  "collect-products": "30 8 * * *",
  "generate-drafts": "0 9 * * *",
  "publish-scheduled": "*/30 * * * *",
  "sync-reports": "30 15 * * *",
  "social-stats": "0 5 * * *",
  "performance-weekly": "0 6 * * 1",
};

describe("JOB_NAMES", () => {
  it("lists the seven batch jobs of the plan in schedule order, then the step 14 stats jobs", () => {
    expect([...JOB_NAMES]).toEqual([
      "price-check",
      "goldbox",
      "topic-suggest",
      "collect-products",
      "generate-drafts",
      "publish-scheduled",
      "sync-reports",
      "social-stats",
      "performance-weekly",
    ]);
  });
});

describe("JOB_SCHEDULES", () => {
  it("uses Asia/Seoul as the cron time zone", () => {
    expect(JOB_TIMEZONE).toBe("Asia/Seoul");
  });

  it("has exactly one schedule per job name", () => {
    expect(Object.keys(JOB_SCHEDULES).sort()).toEqual([...JOB_NAMES].sort());
  });

  it.each(Object.entries(EXPECTED_CRON))("schedules %s at %s KST", (name, cron) => {
    expect(JOB_SCHEDULES[name as JobName].cron).toBe(cron);
  });

  it("gives every job a Korean label for the admin", () => {
    for (const name of JOB_NAMES) {
      expect(JOB_SCHEDULES[name].label.trim().length).toBeGreaterThan(0);
      expect(JOB_SCHEDULES[name].label).toMatch(/[가-힣]/);
    }
  });
});

describe("queues", () => {
  it("marks exactly the jobs that call Coupang", () => {
    expect([...COUPANG_JOBS].sort()).toEqual(
      ["collect-products", "goldbox", "price-check", "sync-reports", "topic-suggest"].sort(),
    );
  });

  it("routes Coupang jobs to the single 'coupang' queue (one at a time) and the rest to 'general'", () => {
    expect(queueFor("price-check")).toBe("coupang");
    expect(queueFor("goldbox")).toBe("coupang");
    expect(queueFor("topic-suggest")).toBe("coupang");
    expect(queueFor("collect-products")).toBe("coupang");
    expect(queueFor("sync-reports")).toBe("coupang");
    expect(queueFor("generate-drafts")).toBe("general");
    expect(queueFor("publish-scheduled")).toBe("general");
  });
});

describe("JOB_OPTIONS", () => {
  it("runs once plus 3 retries with exponential backoff", () => {
    expect(JOB_OPTIONS.attempts).toBe(4);
    expect(JOB_OPTIONS.backoff).toEqual({ type: "exponential", delay: 60_000 });
  });

  it("keeps a bounded number of finished jobs in Redis", () => {
    expect(typeof JOB_OPTIONS.removeOnComplete).toBe("number");
    expect(typeof JOB_OPTIONS.removeOnFail).toBe("number");
    expect(JOB_OPTIONS.removeOnComplete as number).toBeGreaterThan(0);
    expect(JOB_OPTIONS.removeOnFail as number).toBeGreaterThan(0);
  });
});

describe("JobPayloadSchema", () => {
  it("accepts a trigger with optional positive integer ids", () => {
    expect(JobPayloadSchema.parse({ trigger: "manual", topicId: 3 })).toEqual({ trigger: "manual", topicId: 3 });
    expect(JobPayloadSchema.parse({ trigger: "schedule", postId: 7 })).toEqual({ trigger: "schedule", postId: 7 });
  });

  it("defaults trigger to 'schedule'", () => {
    expect(JobPayloadSchema.parse({})).toEqual({ trigger: "schedule" });
  });

  it("rejects unknown keys (strict)", () => {
    expect(() => JobPayloadSchema.parse({ trigger: "manual", bulk: true })).toThrow();
  });

  it("rejects unknown triggers", () => {
    expect(() => JobPayloadSchema.parse({ trigger: "cron" })).toThrow();
  });

  it.each([0, -1, 1.5, "3", null])("rejects topicId %s", (topicId) => {
    expect(() => JobPayloadSchema.parse({ trigger: "manual", topicId })).toThrow();
  });
});

describe("parseJobPayload", () => {
  it("defaults trigger to 'schedule' for scheduled runs", () => {
    expect(parseJobPayload("goldbox", {})).toEqual({ trigger: "schedule" });
    expect(parseJobPayload("price-check", { trigger: "schedule" })).toEqual({ trigger: "schedule" });
  });

  it("collect-products accepts an optional topicId only", () => {
    expect(parseJobPayload("collect-products", { trigger: "manual", topicId: 4 })).toEqual({ trigger: "manual", topicId: 4 });
    expect(parseJobPayload("collect-products", { trigger: "manual" })).toEqual({ trigger: "manual" });
    expect(() => parseJobPayload("collect-products", { trigger: "manual", postId: 1 })).toThrow();
  });

  it("generate-drafts and price-check accept an optional postId only", () => {
    expect(parseJobPayload("price-check", { trigger: "manual", postId: 2 })).toEqual({ trigger: "manual", postId: 2 });
    expect(() => parseJobPayload("price-check", { trigger: "manual", topicId: 1 })).toThrow();
    expect(parseJobPayload("generate-drafts", { trigger: "manual", postId: 2 })).toEqual({ trigger: "manual", postId: 2 });
    expect(() => parseJobPayload("generate-drafts", { trigger: "manual", topicId: 1 })).toThrow();
  });

  it.each(["goldbox", "topic-suggest", "publish-scheduled", "sync-reports"] as const)(
    "%s accepts neither topicId nor postId",
    (name) => {
      expect(() => parseJobPayload(name, { trigger: "manual", topicId: 1 })).toThrow();
      expect(() => parseJobPayload(name, { trigger: "manual", postId: 1 })).toThrow();
      expect(parseJobPayload(name, { trigger: "manual" })).toEqual({ trigger: "manual" });
    },
  );

  it("rejects an invalid id", () => {
    expect(() => parseJobPayload("collect-products", { trigger: "manual", topicId: -5 })).toThrow();
  });

  it("rejects an unknown job name", () => {
    expect(() => parseJobPayload("publish-everything" as JobName, {})).toThrow();
  });
});

describe("enqueueJob", () => {
  /** A connection that records any use; validation must fail before BullMQ/Redis is touched. */
  function trapConnection() {
    const state = { touched: false };
    const connection = new Proxy(
      {},
      {
        get() {
          state.touched = true;
          throw new Error("Redis connection must not be used");
        },
        has() {
          state.touched = true;
          throw new Error("Redis connection must not be used");
        },
      },
    );
    return { state, connection };
  }

  it("is exported as a function", () => {
    expect(typeof enqueueJob).toBe("function");
  });

  it("rejects an unknown job name before touching Redis", async () => {
    const { state, connection } = trapConnection();
    await expect(
      enqueueJob("publish-everything" as JobName, { trigger: "manual" }, { connection: connection as never }),
    ).rejects.toThrow();
    expect(state.touched).toBe(false);
  });

  it("rejects an invalid payload before touching Redis", async () => {
    const { state, connection } = trapConnection();
    await expect(
      enqueueJob("goldbox", { trigger: "manual", topicId: 1 } as never, { connection: connection as never }),
    ).rejects.toThrow();
    expect(state.touched).toBe(false);
  });
});

// Step 10: reference jobs run only when an admin asks (no cron), on their own queue, without retries.
describe("reference jobs", () => {
  function trapConnection() {
    const state = { touched: false };
    const fail = () => {
      state.touched = true;
      throw new Error("Redis connection must not be used");
    };
    return { state, connection: new Proxy({}, { get: fail, has: fail }) };
  }

  it("are separate from the scheduled jobs and have labels", () => {
    expect([...REFERENCE_JOB_NAMES]).toEqual(["reference-search", "reference-analyze"]);
    for (const name of REFERENCE_JOB_NAMES) {
      expect((JOB_NAMES as readonly string[]).includes(name)).toBe(false);
      expect(REFERENCE_JOB_LABELS[name]).toBeTruthy();
    }
    expect(REFERENCE_QUEUE).toBe("references");
  });

  it("never retry (each attempt may cost a paid analysis)", () => {
    expect(REFERENCE_JOB_OPTIONS.attempts).toBe(1);
  });

  it("reference-search takes a trimmed keyword of 1..50 characters and nothing else", () => {
    expect(parseReferenceJobPayload("reference-search", { keyword: "  주방 정리 " })).toEqual({ keyword: "주방 정리", trigger: "manual" });
    expect(() => parseReferenceJobPayload("reference-search", {})).toThrow();
    expect(() => parseReferenceJobPayload("reference-search", { keyword: "" })).toThrow();
    expect(() => parseReferenceJobPayload("reference-search", { keyword: "가".repeat(51) })).toThrow();
    expect(() => parseReferenceJobPayload("reference-search", { keyword: "a", referenceId: 1 })).toThrow();
  });

  it("reference-analyze takes a referenceId and nothing else", () => {
    expect(parseReferenceJobPayload("reference-analyze", { referenceId: 3 })).toEqual({ referenceId: 3, trigger: "manual" });
    expect(() => parseReferenceJobPayload("reference-analyze", {})).toThrow();
    expect(() => parseReferenceJobPayload("reference-analyze", { referenceId: 0 })).toThrow();
    expect(() => parseReferenceJobPayload("reference-analyze", { referenceId: 1, keyword: "a" })).toThrow();
    expect(() => parseReferenceJobPayload("reference-analyze", { referenceId: 1, extra: true })).toThrow();
  });

  it("rejects unknown reference job names and bad payloads before touching Redis", async () => {
    const { state, connection } = trapConnection();
    await expect(enqueueReferenceJob("reference-all" as ReferenceJobName, {}, { connection: connection as never })).rejects.toThrow();
    await expect(enqueueReferenceJob("reference-analyze", {}, { connection: connection as never })).rejects.toThrow();
    expect(state.touched).toBe(false);
  });
});

// Step 11-1: the video script job runs only when an admin asks (no cron), on its own queue, without retries.
describe("video jobs", () => {
  it("are separate from the scheduled and reference jobs and have Korean labels", () => {
    expect([...VIDEO_JOB_NAMES]).toEqual(["generate-video-script", "generate-video-voice", "render-video", "qa-video", "upload-youtube", "update-youtube", "upload-threads", "delete-threads", "upload-instagram"]);
    for (const name of VIDEO_JOB_NAMES) {
      expect((JOB_NAMES as readonly string[]).includes(name)).toBe(false);
      expect((REFERENCE_JOB_NAMES as readonly string[]).includes(name)).toBe(false);
    }
    expect(VIDEO_JOB_LABELS["generate-video-script"]).toBe("영상 대본 생성");
    expect(VIDEO_JOB_LABELS["generate-video-voice"]).toBe("영상 음성 생성");
    expect(VIDEO_JOB_LABELS["render-video"]).toBe("영상 렌더링");
    expect(VIDEO_JOB_LABELS["qa-video"]).toBe("영상 QA 검사");
    expect(VIDEO_QUEUE).toBe("video");
    expect([REFERENCE_QUEUE, "coupang", "general"]).not.toContain(VIDEO_QUEUE);
  });

  it("never retry and keep a bounded number of finished jobs", () => {
    expect(VIDEO_JOB_OPTIONS).toEqual({ attempts: 1, removeOnComplete: 200, removeOnFail: 500 });
  });

  it("isVideoJobName accepts only video job names", () => {
    expect(isVideoJobName("generate-video-script")).toBe(true);
    expect(isVideoJobName("generate-drafts")).toBe(false);
    expect(isVideoJobName("reference-analyze")).toBe(false);
    expect(isVideoJobName("")).toBe(false);
  });

  it("generate-video-voice takes exactly a videoId (step 11-2)", () => {
    expect(isVideoJobName("generate-video-voice")).toBe(true);
    expect(parseVideoJobPayload("generate-video-voice", { videoId: 4 })).toEqual({ videoId: 4, trigger: "manual" });
    expect(() => parseVideoJobPayload("generate-video-voice", {})).toThrow();
    expect(() => parseVideoJobPayload("generate-video-voice", { postId: 4 })).toThrow();
    expect(() => parseVideoJobPayload("generate-video-voice", { videoId: 4, postId: 1 })).toThrow();
    expect(() => parseVideoJobPayload("generate-video-voice", { videoId: 0 })).toThrow();
    expect(() => parseVideoJobPayload("generate-video-script", { postId: 1, videoId: 4 })).toThrow();
  });

  it("render-video takes exactly a videoId (step 11-3b)", () => {
    expect(isVideoJobName("render-video")).toBe(true);
    expect(parseVideoJobPayload("render-video", { videoId: 9 })).toEqual({ videoId: 9, trigger: "manual" });
    expect(parseVideoJobPayload("render-video", { videoId: 9, freshImages: true })).toMatchObject({ freshImages: true });
    expect(parseVideoJobPayload("generate-video-script", { postId: 1, style: "ad_b" })).toMatchObject({ style: "ad_b" });
    expect(() => parseVideoJobPayload("generate-video-script", { postId: 1, style: "x" })).toThrow();
    expect(() => parseVideoJobPayload("render-video", { videoId: 9, style: "ad_a" })).toThrow();
    expect(() => parseVideoJobPayload("render-video", { postId: 9 })).toThrow();
    expect(parseVideoJobPayload("qa-video", { videoId: 9 })).toEqual({ videoId: 9, trigger: "manual" });
    expect(parseVideoJobPayload("upload-youtube", { socialPostId: 3 })).toEqual({ socialPostId: 3, trigger: "manual" });
    expect(() => parseVideoJobPayload("upload-youtube", { videoId: 3 })).toThrow();
    expect(parseVideoJobPayload("update-youtube", { socialPostId: 3 })).toEqual({ socialPostId: 3, trigger: "manual" });
    expect(parseVideoJobPayload("upload-threads", { socialPostId: 4 })).toEqual({ socialPostId: 4, trigger: "manual" });
    expect(() => parseVideoJobPayload("delete-threads", { videoId: 4 })).toThrow();
    expect(parseVideoJobPayload("upload-instagram", { socialPostId: 5 })).toEqual({ socialPostId: 5, trigger: "manual" });
  });

  it("VideoJobPayloadSchema takes a positive postId and defaults trigger to manual", () => {
    expect(VideoJobPayloadSchema.parse({ postId: 3 })).toEqual({ postId: 3, trigger: "manual" });
    expect(VideoJobPayloadSchema.parse({ postId: 3, trigger: "manual" })).toEqual({ postId: 3, trigger: "manual" });
    expect(VideoJobPayloadSchema.safeParse({ postId: 3, trigger: "schedule" }).success).toBe(false);
  });

  it("generate-video-script takes exactly a postId", () => {
    expect(parseVideoJobPayload("generate-video-script", { postId: 7 })).toEqual({ postId: 7, trigger: "manual" });
    expect(() => parseVideoJobPayload("generate-video-script", {})).toThrow();
    expect(() => parseVideoJobPayload("generate-video-script", undefined)).toThrow();
    expect(() => parseVideoJobPayload("generate-video-script", { postId: 1, extra: true })).toThrow();
    expect(() => parseVideoJobPayload("generate-video-script", { postId: 1, trigger: "schedule" })).toThrow();
  });

  it.each([0, -1, 1.5, "3", null])("rejects postId %s", (postId) => {
    expect(() => parseVideoJobPayload("generate-video-script", { postId })).toThrow();
  });

  it("rejects an unknown video job name", () => {
    expect(() => parseVideoJobPayload("render-video" as VideoJobName, { postId: 1 })).toThrow();
  });

  it("rejects unknown names and bad payloads before touching Redis", async () => {
    const state = { touched: false };
    const fail = () => {
      state.touched = true;
      throw new Error("Redis connection must not be used");
    };
    const connection = new Proxy({}, { get: fail, has: fail });
    await expect(enqueueVideoJob("render-video" as VideoJobName, { postId: 1 }, { connection: connection as never })).rejects.toThrow();
    await expect(enqueueVideoJob("generate-video-script", {}, { connection: connection as never })).rejects.toThrow();
    expect(state.touched).toBe(false);
  });
});
