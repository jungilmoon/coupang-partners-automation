// Step 10: reference search + analysis jobs (mock YouTube and analyzer; no network).
import { ReferenceAnalysisSchema, addManualReference, getReference, listReferences, type ReferenceAnalysis, type YoutubeVideoMeta } from "@repo/content";
import { schema } from "@repo/db";
import { MOCK_ANALYSIS, mockVideos, type ReferenceAnalyzer, type YoutubeClient } from "@repo/video";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, createTestDb, type TestDb } from "../test-helpers";
import { MAX_MANUAL_SEC, MAX_SEARCH_SEC, SEARCH_PICK, runReferenceAnalyze, runReferenceSearch, type ReferenceDeps } from "./references";

function fakeYoutube(videos: (keyword: string) => YoutubeVideoMeta[] = mockVideos): YoutubeClient & {
  searchShorts: ReturnType<typeof vi.fn>;
  getVideos: ReturnType<typeof vi.fn>;
} {
  return {
    searchShorts: vi.fn(async (k: string) => videos(k)),
    getVideos: vi.fn(async (ids: string[]) =>
      ids.map((id) => ({ videoId: id, title: "붙여넣은 영상", channelTitle: "채널", durationSec: 40, viewCount: 7, publishedAt: null })),
    ),
  };
}

function fakeAnalyzer(fail: (videoId: string) => boolean = () => false): ReferenceAnalyzer & { analyze: ReturnType<typeof vi.fn> } {
  return {
    model: "fake-analyzer",
    analyze: vi.fn(async (videoId: string): Promise<ReferenceAnalysis> => {
      if (fail(videoId)) throw new Error(`analysis failed for ${videoId}`);
      return structuredClone(MOCK_ANALYSIS);
    }),
  };
}

function deps(db: TestDb, over: Partial<ReferenceDeps> = {}): ReferenceDeps {
  return { db, now: () => NOW, youtube: fakeYoutube(), analyzer: fakeAnalyzer(), ...over };
}

describe("runReferenceSearch", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it(`stores and analyzes the ${SEARCH_PICK} most viewed videos of at most ${MAX_SEARCH_SEC}s`, async () => {
    const d = deps(db);
    const detail = await runReferenceSearch(d, { keyword: "주방 정리" });

    const expected = mockVideos("주방 정리")
      .filter((v) => v.durationSec <= MAX_SEARCH_SEC)
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, SEARCH_PICK);
    const rows = await listReferences(db);
    expect(rows).toHaveLength(SEARCH_PICK);
    expect(new Set(rows.map((r) => r.youtubeVideoId))).toEqual(new Set(expected.map((v) => v.videoId)));
    for (const r of rows) {
      expect(r).toMatchObject({ source: "search", keyword: "주방 정리", status: "analyzed", model: "fake-analyzer", analysis: MOCK_ANALYSIS });
      expect(r.durationSec).toBeLessThanOrEqual(MAX_SEARCH_SEC);
    }
    expect(detail).toEqual({ found: 8, added: SEARCH_PICK, analyzed: SEARCH_PICK, failed: 0 });
    expect(d.analyzer.analyze).toHaveBeenCalledTimes(SEARCH_PICK);
  });

  it("skips videos already stored and fills up with the next ones", async () => {
    const first = mockVideos("텐트")[0]!;
    await addManualReference(db, { url: `https://youtu.be/${first.videoId}` });
    const detail = await runReferenceSearch(deps(db), { keyword: "텐트" });
    expect(detail.added).toBe(SEARCH_PICK); // 6 videos are <= 60s; the most viewed one is already stored
    expect(await listReferences(db)).toHaveLength(SEARCH_PICK + 1);
  });

  it("marks a failed analysis as failed and continues with the others", async () => {
    const bad = mockVideos("의자")[1]!.videoId;
    const detail = await runReferenceSearch(deps(db, { analyzer: fakeAnalyzer((id) => id === bad) }), { keyword: "의자" });
    expect(detail).toMatchObject({ analyzed: SEARCH_PICK - 1, failed: 1 });
    const failed = (await listReferences(db)).find((r) => r.youtubeVideoId === bad)!;
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("analysis failed");
  });

  it("fails the job when every analysis failed", async () => {
    await expect(runReferenceSearch(deps(db, { analyzer: fakeAnalyzer(() => true) }), { keyword: "의자" })).rejects.toThrow(/분석/);
  });

  it("does nothing when no video is short enough", async () => {
    const youtube = fakeYoutube((k) => mockVideos(k).map((v) => ({ ...v, durationSec: 120 })));
    const detail = await runReferenceSearch(deps(db, { youtube }), { keyword: "의자" });
    expect(detail).toEqual({ found: 8, added: 0, analyzed: 0, failed: 0 });
  });

  it("stores no file or transcript: only the schema columns", async () => {
    await runReferenceSearch(deps(db), { keyword: "주방 정리" });
    const [row] = await db.select().from(schema.videoReferences).limit(1);
    expect(Object.keys(row!).some((k) => /file|thumb|frame|transcript|caption|video_url|blob/i.test(k))).toBe(false);
  });
});

describe("runReferenceAnalyze", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("fetches metadata for a pasted URL, then analyzes it", async () => {
    const { id } = await addManualReference(db, { url: "https://youtu.be/aaaaaaaaaaa" });
    const d = deps(db);
    await expect(runReferenceAnalyze(d, { referenceId: id })).resolves.toEqual({ analyzed: 1 });
    expect(d.youtube.getVideos).toHaveBeenCalledWith(["aaaaaaaaaaa"]);
    expect(await getReference(db, id)).toMatchObject({ title: "붙여넣은 영상", durationSec: 40, status: "analyzed", analysis: MOCK_ANALYSIS });
  });

  it("re-analyzes a failed reference without fetching metadata again", async () => {
    const [v] = mockVideos("텐트");
    await runReferenceSearch(deps(db, { analyzer: fakeAnalyzer(() => true), youtube: fakeYoutube(() => [v!]) }), { keyword: "텐트" }).catch(() => undefined);
    const [row] = await listReferences(db);
    expect(row!.status).toBe("failed");
    const d = deps(db);
    await runReferenceAnalyze(d, { referenceId: row!.id });
    expect(d.youtube.getVideos).not.toHaveBeenCalled();
    expect(await getReference(db, row!.id)).toMatchObject({ status: "analyzed", error: null });
  });

  it(`refuses a pasted video longer than ${MAX_MANUAL_SEC}s without analyzing it`, async () => {
    const { id } = await addManualReference(db, { url: "https://youtu.be/aaaaaaaaaaa" });
    const youtube = fakeYoutube();
    youtube.getVideos.mockResolvedValue([{ videoId: "aaaaaaaaaaa", title: "긴 영상", channelTitle: "c", durationSec: MAX_MANUAL_SEC + 1, viewCount: 1, publishedAt: null }]);
    const d = deps(db, { youtube });
    await expect(runReferenceAnalyze(d, { referenceId: id })).rejects.toThrow(/3분/);
    expect(d.analyzer.analyze).not.toHaveBeenCalled();
    expect(await getReference(db, id)).toMatchObject({ status: "failed" });
  });

  it("marks a private or deleted video as failed", async () => {
    const { id } = await addManualReference(db, { url: "https://youtu.be/aaaaaaaaaaa" });
    const youtube = fakeYoutube();
    youtube.getVideos.mockResolvedValue([]);
    await expect(runReferenceAnalyze(deps(db, { youtube }), { referenceId: id })).rejects.toThrow(/찾을 수 없/);
    expect(await getReference(db, id)).toMatchObject({ status: "failed" });
  });

  it("records the analysis error on the reference and fails the job", async () => {
    const { id } = await addManualReference(db, { url: "https://youtu.be/aaaaaaaaaaa" });
    await expect(runReferenceAnalyze(deps(db, { analyzer: fakeAnalyzer(() => true) }), { referenceId: id })).rejects.toThrow();
    expect(await getReference(db, id)).toMatchObject({ status: "failed", error: expect.stringContaining("analysis failed") });
  });

  it("fails for an unknown reference id", async () => {
    await expect(runReferenceAnalyze(deps(db), { referenceId: 999 })).rejects.toThrow();
  });

  it("stores a Korean explanation, not raw schema JSON, when the analysis is rejected", async () => {
    const { id } = await addManualReference(db, { url: "https://youtu.be/aaaaaaaaaaa" });
    const analyzer = fakeAnalyzer();
    analyzer.analyze.mockImplementation(async () =>
      ReferenceAnalysisSchema.parse({ ...MOCK_ANALYSIS, takeaways: ["\"이거 하나면 주방 정리가 끝납니다 여러분\" 그대로"] }),
    );
    await expect(runReferenceAnalyze(deps(db, { analyzer }), { referenceId: id })).rejects.toThrow(/형식에 맞지 않아/);
    const row = await getReference(db, id);
    expect(row!.error).toContain("적용할 점 1번: 대사를 따옴표로 옮겨 적음");
    expect(row!.error).not.toContain('"code"');
  });
});
