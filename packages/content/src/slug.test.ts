import { describe, expect, it } from "vitest";
import * as contentIndex from "./index";
import { defaultDraftSlug, isValidSlug } from "./slug";

describe("slug", () => {
  it("is exported from the package index", () => {
    expect(contentIndex.isValidSlug).toBe(isValidSlug);
    expect(contentIndex.defaultDraftSlug).toBe(defaultDraftSlug);
  });

  describe("isValidSlug", () => {
    it.each(["air-fryer-guide", "winter-camping-guide", "usb-c-hub-2026", "abc", "a1b", "draft-20261127"])(
      "accepts %s",
      (s) => {
        expect(isValidSlug(s)).toBe(true);
      },
    );

    it.each([
      ["Korean text", "무선-이어폰"],
      ["Korean mixed with ASCII", "무선-이어폰-draft-1"],
      ["a space", "air fryer"],
      ["uppercase", "Air-Fryer"],
      ["a leading hyphen", "-air-fryer"],
      ["a trailing hyphen", "air-fryer-"],
      ["a double hyphen", "air--fryer"],
      ["an underscore", "air_fryer"],
      ["a slash", "guide/air-fryer"],
      ["a dot", "air.fryer"],
      ["a percent-encoded character", "air%20fryer"],
      ["the empty string", ""],
      ["too short (2 chars)", "ab"],
      ["a newline", "air-fryer\n"],
    ])("rejects %s", (_label, s) => {
      expect(isValidSlug(s)).toBe(false);
    });

    it("accepts exactly 3 and 80 characters and rejects 81", () => {
      expect(isValidSlug("a".repeat(3))).toBe(true);
      expect(isValidSlug("a".repeat(80))).toBe(true);
      expect(isValidSlug("a".repeat(81))).toBe(false);
      expect(isValidSlug(`${"ab-".repeat(26)}ab`)).toBe(true); // 80 chars
      expect(isValidSlug(`${"ab-".repeat(26)}abc`)).toBe(false); // 81 chars
    });
  });

  describe("defaultDraftSlug", () => {
    it("returns a valid slug starting with draft-", () => {
      const slug = defaultDraftSlug(new Date("2026-11-27T00:00:00Z"));
      expect(slug.startsWith("draft-")).toBe(true);
      expect(isValidSlug(slug)).toBe(true);
    });

    it("returns different slugs for different times", () => {
      const a = defaultDraftSlug(new Date("2026-11-27T00:00:00Z"));
      const b = defaultDraftSlug(new Date("2026-11-27T00:00:01Z"));
      const c = defaultDraftSlug(new Date("2026-11-28T00:00:00Z"));
      expect(new Set([a, b, c]).size).toBe(3);
      for (const s of [a, b, c]) expect(isValidSlug(s)).toBe(true);
    });
  });
});
