// The production DB is never seeded, so the worker installs guide prompt v1 on startup when no
// guide prompt exists yet. It never touches existing versions (edited in /admin/settings/prompts).
import { readFileSync } from "node:fs";
import type { ContentDb } from "@repo/content";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";

const GUIDE_PROMPT_V1 = new URL("../../../packages/content/src/prompts/guide.v1.md", import.meta.url);

export async function ensureDefaultPrompts(db: ContentDb): Promise<{ installed: boolean }> {
  const [existing] = await db.select({ id: schema.prompts.id }).from(schema.prompts).where(eq(schema.prompts.postType, "guide")).limit(1);
  if (existing) return { installed: false };
  await db.insert(schema.prompts).values({ postType: "guide", version: 1, body: readFileSync(GUIDE_PROMPT_V1, "utf8"), isActive: true });
  return { installed: true };
}
