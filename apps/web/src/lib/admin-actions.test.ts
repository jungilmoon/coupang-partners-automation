// Server Actions are public endpoints: every exported action must check the admin first.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(fileURLToPath(new URL("../app/admin/(panel)/actions.ts", import.meta.url)), "utf8");

describe("admin server actions", () => {
  const actions = [...source.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\s*\n\s*([^\n]+)/g)].map((m) => ({
    name: m[1]!,
    firstLine: m[2]!.trim(),
  }));

  it("finds the actions, including the step 10 reference actions", () => {
    const names = actions.map((a) => a.name);
    expect(names).toEqual(expect.arrayContaining(["searchReferencesAction", "addReferenceUrlAction", "retryReferenceAction"]));
    expect(actions).toHaveLength(source.match(/export async function /g)!.length);
  });

  it("every exported action starts with requireAdmin()", () => {
    for (const a of actions) expect(a.firstLine, a.name).toMatch(/^(?:const \w+ = )?await requireAdmin\(/);
  });

  it("video actions require the operator role (they spend LLM cost)", () => {
    const video = actions.filter((x) => /Video/.test(x.name));
    expect(video.map((x) => x.name)).toContain("generateVideoScriptAction");
    for (const a of video) expect(a.firstLine, a.name).toBe('await requireAdmin("operator");');
  });

  it("reference actions require the operator role (they spend API quota and Gemini cost)", () => {
    for (const a of actions.filter((x) => /Reference/.test(x.name))) expect(a.firstLine, a.name).toBe('await requireAdmin("operator");');
  });
});
