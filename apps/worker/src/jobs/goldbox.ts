// 07:40 KST — today's gold box deals for /deals (one goldbox call + one deeplink call).
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { createLinks, kstDate, upsertApiProduct } from "./shared";
import type { JobDeps, JobDetail } from "./types";

export async function runGoldbox(deps: JobDeps): Promise<JobDetail> {
  const { db, coupang } = deps;
  const now = deps.now();
  const today = kstDate(now);

  const items = await coupang.goldbox();
  const categories = await db.select({ id: schema.categories.id, name: schema.categories.name }).from(schema.categories);
  const categoryByName = new Map(categories.map((c) => [c.name, c.id]));

  const productIds: number[] = [];
  for (const p of items) {
    const categoryId = (p.categoryName && categoryByName.get(p.categoryName)) || null;
    productIds.push(await upsertApiProduct(db, p, { categoryId, now }));
  }
  await createLinks(
    db,
    coupang,
    items.map((p, i) => ({ productId: productIds[i]!, url: p.productUrl })),
    deps.subId,
  );

  // Replace today's list; other days stay as the /deals/[date] archive.
  await db.delete(schema.deals).where(eq(schema.deals.dealDate, today));
  if (productIds.length > 0) {
    await db
      .insert(schema.deals)
      .values(productIds.map((productId, i) => ({ dealDate: today, productId, rank: i + 1, collectedAt: now })))
      .onConflictDoNothing();
  }
  await deps.revalidate();
  return { deals: productIds.length };
}
