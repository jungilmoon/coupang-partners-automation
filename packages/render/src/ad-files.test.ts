import { mkdirSync, mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectAdFiles } from "./ad-files";

const dirs = () => [mkdtempSync(join(tmpdir(), "ad-in-")), mkdtempSync(join(tmpdir(), "ad-out-"))] as const;

describe("collectAdFiles", () => {
  it("uses the best file each scene has and the first picture where one is missing", () => {
    const [imagesDir, publicDir] = dirs();
    for (const f of ["ad-0-a.jpg", "ad-1-a.jpg", "cutout-1.png"]) writeFileSync(join(imagesDir, f), "x");
    mkdirSync(join(imagesDir, "ad-1"));
    for (const f of ["000.jpg", "001.jpg"]) writeFileSync(join(imagesDir, "ad-1", f), "x");
    expect(collectAdFiles({ imagesDir, publicDir, sceneCount: 3 })).toEqual({
      scenes: [{ frames: 0, still: "ad-0-a.jpg" }, { frames: 2, still: "ad-1-a.jpg" }, { frames: 0, still: "ad-0-a.jpg" }],
      cover: "ad-0-a.jpg",
      cutouts: [null, "cutout-1.png", null],
      clip: null,
    });
    expect(existsSync(join(publicDir, "ad-1", "001.jpg"))).toBe(true);
  });
  it("is undefined without the first picture (classic look)", () => {
    const [imagesDir, publicDir] = dirs();
    expect(collectAdFiles({ imagesDir, publicDir, sceneCount: 3 })).toBeUndefined();
  });
});
