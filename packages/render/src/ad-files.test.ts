import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectAdFiles, photoMark } from "./ad-files";

const dirs = () => [mkdtempSync(join(tmpdir(), "ad-in-")), mkdtempSync(join(tmpdir(), "ad-out-"))] as const;

describe("collectAdFiles", () => {
  const frames = (dir: string, i: number, n: number) => {
    mkdirSync(join(dir, `ad-${i}`));
    for (let k = 0; k < n; k++) writeFileSync(join(dir, `ad-${i}`, `${String(k).padStart(3, "0")}.jpg`), `${i}-${k}`);
  };
  it("counts the footage of each scene and takes the cover and the clean ending from it", () => {
    const [imagesDir, publicDir] = dirs();
    frames(imagesDir, 0, 11);
    frames(imagesDir, 2, 6);
    for (const f of ["still-2.jpg", "cutout-3.png", "other-0.png", "other-2.png"]) writeFileSync(join(imagesDir, f), "x");
    expect(collectAdFiles({ imagesDir, publicDir, staged: 3, scenes: 4 })).toEqual({
      scenes: [{ frames: 11, drawn: false }, { frames: 0, drawn: false }, { frames: 6, drawn: true }],
      last: { src: "ad-last.jpg", drawn: true },
      cover: { src: "ad-cover.jpg", drawn: false },
      cutouts: [null, null, null, "cutout-3.png"],
      clip: null,
      others: ["other-0.png", "other-2.png"],
    });
    expect(readFileSync(join(publicDir, "ad-cover.jpg"), "utf8")).toBe("0-3");
    expect(readFileSync(join(publicDir, "ad-last.jpg"), "utf8")).toBe("2-3");
    expect(existsSync(join(publicDir, "ad-2", "005.jpg"))).toBe(true);
  });
  it("shows the other products as photo cards when one of them cannot be cut out", () => {
    const [imagesDir, publicDir] = dirs();
    for (const f of ["other-photo-0.jpg", "other-photo-1.jpg", "other-0.png"]) writeFileSync(join(imagesDir, f), "x");
    const others = () => collectAdFiles({ imagesDir, publicDir, staged: 6, scenes: 7 }).others;
    expect(others()).toEqual(["other-photo-0.jpg", "other-photo-1.jpg"]);
    writeFileSync(join(imagesDir, "other-1.png"), "x");
    expect(others()).toEqual(["other-0.png", "other-1.png"]);
  });
  it("never puts the mess of the opening behind the last screen", () => {
    const [imagesDir, publicDir] = dirs();
    frames(imagesDir, 0, 4);
    expect(collectAdFiles({ imagesDir, publicDir, staged: 6, scenes: 7 })).toMatchObject({ last: null, cover: { src: "ad-cover.jpg" } });
  });
  it("a real photo is not labelled as drawn", () => {
    const [imagesDir, publicDir] = dirs();
    frames(imagesDir, 0, 2);
    frames(imagesDir, 1, 2);
    for (const f of ["still-0.jpg", "still-1.jpg", photoMark(1)]) writeFileSync(join(imagesDir, f), "x");
    expect(collectAdFiles({ imagesDir, publicDir, staged: 6, scenes: 7 }).scenes.slice(0, 2)).toEqual([{ frames: 2, drawn: true }, { frames: 2, drawn: false }]);
  });
  it("without any picture every scene shows the product, never the old look", () => {
    const [imagesDir, publicDir] = dirs();
    expect(collectAdFiles({ imagesDir, publicDir, staged: 6, scenes: 7 })).toMatchObject({ scenes: Array(6).fill({ frames: 0, drawn: false }), last: null, cover: null, clip: null });
  });
});
