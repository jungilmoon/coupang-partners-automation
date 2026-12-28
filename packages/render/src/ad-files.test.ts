import { mkdirSync, mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectAdFiles } from "./ad-files";

const dirs = () => [mkdtempSync(join(tmpdir(), "ad-in-")), mkdtempSync(join(tmpdir(), "ad-out-"))] as const;

const moves = [{ frames: ["cover", "shock"] }, { frames: ["shock", "worse"] }, { frames: ["worse", "done"] }, { frames: [] }];

describe("collectAdFiles", () => {
  it("uses the best file each scene has and the moment before where one is missing", () => {
    const [imagesDir, publicDir] = dirs();
    for (const f of ["ad-shock.jpg", "ad-done.jpg", "cutout-1.png"]) writeFileSync(join(imagesDir, f), "x");
    mkdirSync(join(imagesDir, "ad-1"));
    for (const f of ["000.jpg", "001.jpg"]) writeFileSync(join(imagesDir, "ad-1", f), "x");
    expect(collectAdFiles({ imagesDir, publicDir, moves })).toEqual({
      scenes: [
        { frames: 0, still: "ad-shock.jpg" },
        { frames: 2, still: "ad-shock.jpg" },
        { frames: 0, still: "ad-done.jpg" },
        { frames: 0, still: "ad-done.jpg" },
      ],
      last: "ad-done.jpg",
      cover: "ad-shock.jpg",
      cutouts: [null, "cutout-1.png", null, null],
      clip: null,
    });
    expect(existsSync(join(publicDir, "ad-1", "001.jpg"))).toBe(true);
  });
  it("is undefined without the first picture (classic look)", () => {
    const [imagesDir, publicDir] = dirs();
    expect(collectAdFiles({ imagesDir, publicDir, moves })).toBeUndefined();
  });
});
