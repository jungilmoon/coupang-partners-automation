import { describe, expect, it } from "vitest";
import { ARROW_STYLES, ENTER_STYLES, coverExit, isBlinking, SAFE_AREA, SCENE_LABELS, activeWordIndex, arrowFor, bubbleFor, enterStyleFor, mouthOpen, msToFrames, sceneWindows, summaryPoints } from "./timing";

describe("timing helpers", () => {
  it("turns milliseconds into whole frames at 30fps", () => {
    expect(msToFrames(0, 30)).toBe(0);
    expect(msToFrames(1000, 30)).toBe(30);
    expect(msToFrames(3500, 30)).toBe(105);
    expect(msToFrames(33, 30)).toBe(1);
  });

  it("keeps each scene on screen until the next one starts (the pause belongs to the earlier scene)", () => {
    const w = sceneWindows(
      [
        { startMs: 0, durationMs: 7000 },
        { startMs: 7300, durationMs: 6000 },
      ],
      13300,
      30,
    );
    expect(w).toEqual([
      { from: 0, durationInFrames: 219 },
      { from: 219, durationInFrames: 180 },
    ]);
  });

  it("labels every scene kind in Korean", () => {
    expect(SCENE_LABELS).toEqual({ intro: "알아보기", product: "추천", compare: "비교 포인트", summary: "정리" });
  });

  it("keeps text out of the platform button zones (bottom 20%, right 15%)", () => {
    expect(SAFE_AREA.bottom).toBeGreaterThanOrEqual(1920 * 0.2);
    expect(SAFE_AREA.right).toBeGreaterThanOrEqual(1080 * 0.15);
  });
});

describe("motion helpers", () => {
  it("highlights the word being read, spreading words over the subtitle by length", () => {
    const text = "짧게 아주길게읽는낱말 끝";
    expect(activeWordIndex(text, 0, 60)).toBe(0);
    expect(activeWordIndex(text, 20, 60)).toBe(1);
    expect(activeWordIndex(text, 59, 60)).toBe(2);
    expect(activeWordIndex(text, 999, 60)).toBe(2);
  });

  it("gives neighbouring scenes different entrances", () => {
    const styles = [0, 1, 2, 3, 4, 5].map(enterStyleFor);
    for (let i = 1; i < styles.length; i++) expect(styles[i]).not.toBe(styles[i - 1]);
    expect(new Set(styles).size).toBe(ENTER_STYLES.length);
  });
});

describe("presenter helpers", () => {
  it("gives the presenter short fixed interjections with no numbers, varied across product scenes", () => {
    const products = [0, 1, 2, 3, 4].map((i) => bubbleFor("product", i));
    expect(new Set(products).size).toBe(5);
    for (const kind of ["intro", "product", "compare", "summary"] as const) {
      for (let i = 0; i < 6; i++) expect(bubbleFor(kind, i)).not.toMatch(/\d|원/);
    }
    expect(bubbleFor("summary", 0)).toBe("기억하세요!");
  });

  it("turns the summary caption into checklist items", () => {
    expect(summaryPoints("두께와 질감·포장 방식 확인")).toEqual(["두께와 질감", "포장 방식"]);
    expect(summaryPoints("쓰임새부터 정하기")).toEqual(["쓰임새부터 정하기"]);
  });

  it("opens the mouth with loudness, closed in silence and capped when loud", () => {
    expect(mouthOpen(0)).toBe(0);
    expect(mouthOpen(0.005)).toBe(0);
    expect(mouthOpen(0.2)).toBeGreaterThan(0.3);
    expect(mouthOpen(5)).toBe(1);
  });
});

describe("arrow variety", () => {
  it("never repeats the arrow motion or head on neighbouring scenes and uses every kind", () => {
    const arrows = Array.from({ length: 12 }, (_, i) => arrowFor(i));
    for (let i = 1; i < arrows.length; i++) {
      expect(arrows[i]!.motion).not.toBe(arrows[i - 1]!.motion);
      expect(arrows[i]!.head).not.toBe(arrows[i - 1]!.head);
    }
    expect(new Set(arrows.map((a) => a.motion)).size).toBe(ARROW_STYLES.motions.length);
    expect(new Set(arrows.map((a) => a.head)).size).toBe(ARROW_STYLES.heads.length);
  });
});

describe("cover frame", () => {
  it("never blinks in the first half second (frame 0 is the cover/thumbnail), then blinks regularly", () => {
    for (let f = 0; f < 15; f++) expect(isBlinking(f)).toBe(false);
    const blinks = Array.from({ length: 300 }, (_, f) => isBlinking(f)).filter(Boolean).length;
    expect(blinks).toBeGreaterThan(0);
  });

  it("shows the cover fully, then zooms it out of the way over the last frames", () => {
    expect(coverExit(0, 36)).toEqual({ opacity: 1, scale: 1 });
    expect(coverExit(27, 36)).toEqual({ opacity: 1, scale: 1 });
    const mid = coverExit(32, 36);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    expect(mid.scale).toBeGreaterThan(1);
    expect(coverExit(36, 36).opacity).toBe(0);
    expect(coverExit(80, 36).opacity).toBe(0);
  });
});
