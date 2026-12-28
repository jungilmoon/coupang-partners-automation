// The Remotion template bundles "@repo/content/browser" for Chrome: it must not import the DB
// client (postgres needs Node's stream module) or anything else Node-only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as browser from "./browser";
import { DISCLOSURE_TEXT } from "./disclosure";
import * as index from "./index";

describe("@repo/content/browser", () => {
  it("exposes the fixed disclosure and the render constants, same values as the main entry", () => {
    expect(browser.DISCLOSURE_TEXT).toBe(DISCLOSURE_TEXT);
    expect(browser.DISCLOSURE_MIN_MS).toBe(index.DISCLOSURE_MIN_MS);
    expect(browser.RENDER_FPS).toBe(index.RENDER_FPS);
    expect(browser.END_CARD_MS).toBe(index.END_CARD_MS);
    expect(browser.SCENE_ICONS).toContain("hand");
  });

  it("only imports dependency-free modules (types are erased)", () => {
    const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    const valueImports = (src: string) => [...src.matchAll(/^(?:import|export) (?!type)[^;]*from "([^"]+)"/gm)].map((m) => m[1]);
    expect(valueImports(read("./browser.ts"))).toEqual(["./disclosure", "./draft-search", "./forbidden-fix", "./render-constants", "./video-icons", "./video-style"]);
    for (const f of ["./disclosure.ts", "./render-constants.ts", "./video-style.ts"]) expect(read(f)).not.toMatch(/^import /m);
    for (const f of ["./video-icons.ts", "./draft-search.ts", "./forbidden-fix.ts"]) expect(read(f)).not.toMatch(/^import (?!type)/m);
  });
});
