import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUBLIC_TAG } from "./cache-tags";

describe("cache tags", () => {
  it("names the public-site cache tag shared by the reader pages, admin actions and /api/revalidate", () => {
    expect(PUBLIC_TAG).toBe("public-site");
  });

  it("can be imported from a Route Handler and tests (no server-only import)", () => {
    const source = readFileSync(new URL("./cache-tags.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/["']server-only["']/);
  });
});
