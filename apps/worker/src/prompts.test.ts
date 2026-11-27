import { createPromptVersion, getActivePrompt } from "@repo/content";
import { schema } from "@repo/db";
import { describe, expect, it } from "vitest";
import { ensureDefaultPrompts } from "./prompts";
import { createTestDb } from "./test-helpers";

describe("ensureDefaultPrompts", () => {
  it("installs guide prompt v1 into an empty (unseeded) DB", async () => {
    const db = await createTestDb();
    expect(await ensureDefaultPrompts(db)).toEqual({ installed: true });
    const prompt = await getActivePrompt(db, "guide");
    expect(prompt.version).toBe(1);
    expect(prompt.body.length).toBeGreaterThan(100);
  });

  it("does nothing when a guide prompt already exists (keeps edited versions)", async () => {
    const db = await createTestDb();
    await ensureDefaultPrompts(db);
    await createPromptVersion(db, "guide", "운영자가 고친 프롬프트 본문입니다.");
    expect(await ensureDefaultPrompts(db)).toEqual({ installed: false });
    expect(await db.select().from(schema.prompts)).toHaveLength(2);
    expect((await getActivePrompt(db, "guide")).version).toBe(2);
  });
});
