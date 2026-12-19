// Step 15: one row per draft or video with the machine's verdict next to a person's (the latest
// human decision wins). Only human decisions are recorded; automatic ones are not. Kept free of
// review.ts imports so review.ts can record approvals without an import cycle.
import { schema } from "@repo/db";
import { desc, eq } from "drizzle-orm";
import type { ContentDb } from "./db";

export type DecisionKind = "draft" | "video";
export type Verdict = "pass" | "fail";

export async function recordDecision(
  db: ContentDb,
  { kind, targetId, autoVerdict, humanVerdict, now }: { kind: DecisionKind; targetId: number; autoVerdict: Verdict; humanVerdict: Verdict; now: Date },
): Promise<void> {
  const d = schema.automationDecisions;
  await db
    .insert(d)
    .values({ kind, targetId, autoVerdict, humanVerdict, decidedAt: now })
    .onConflictDoUpdate({ target: [d.kind, d.targetId], set: { autoVerdict, humanVerdict, decidedAt: now } });
}

/** Share of the last `last` human decisions that matched the machine (null with no decisions). */
export async function agreementRate(db: ContentDb, { kind, last = 30 }: { kind: DecisionKind; last?: number }): Promise<{ rate: number | null; n: number }> {
  const d = schema.automationDecisions;
  const rows = await db
    .select({ a: d.autoVerdict, h: d.humanVerdict })
    .from(d)
    .where(eq(d.kind, kind))
    .orderBy(desc(d.decidedAt), desc(d.id))
    .limit(last);
  if (rows.length === 0) return { rate: null, n: 0 };
  return { rate: rows.filter((r) => r.a === r.h).length / rows.length, n: rows.length };
}
