// Step 11-3: AI mood backgrounds (Cloudflare Workers AI). Spaces only, never the product.
import { describe, expect, it } from "vitest";
import { BACKDROP_RULES, backdropPrompt, isKnownBackdrop } from "./video-backdrops";
import { SCENE_ICONS } from "./video-icons";

describe("backdropPrompt", () => {
  it("describes a space that fits the scene, with the fixed safety rules", () => {
    const p = backdropPrompt("hand", 1);
    expect(p).toMatch(/kitchen/i);
    expect(p.endsWith(BACKDROP_RULES)).toBe(true);
    expect(BACKDROP_RULES).toMatch(/no people/);
    expect(BACKDROP_RULES).toMatch(/no text/);
    expect(BACKDROP_RULES).toMatch(/no logos/);
    expect(BACKDROP_RULES).toMatch(/no products/);
  });

  it("varies the shot between neighbouring scenes with the same icon", () => {
    expect(backdropPrompt("hand", 1)).not.toBe(backdropPrompt("hand", 2));
  });

  it("covers every icon and uses only fixed English text (no product names, brands or Korean)", () => {
    for (const icon of SCENE_ICONS) {
      for (let i = 0; i < 4; i++) {
        const p = backdropPrompt(icon, i);
        expect(p).toMatch(/^[\x20-\x7e]+$/);
        expect(p).not.toMatch(/coupang|rocket/i);
      }
    }
  });
});

describe("isKnownBackdrop", () => {
  it("accepts only prompts built by backdropPrompt, so no product name or brand can reach the AI", () => {
    expect(isKnownBackdrop(backdropPrompt("hand", 0))).toBe(true);
    expect(isKnownBackdrop(`Cinematic photo of Nike gloves on a table${BACKDROP_RULES}`)).toBe(false);
    expect(isKnownBackdrop("")).toBe(false);
  });
});
