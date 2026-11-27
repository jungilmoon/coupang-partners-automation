// Step 7: /deals reads the gold box deals the worker collected (DB only, never Coupang).
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import * as contentIndex from "./index";
import { listDeals } from "./public-site";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const DATE = "2026-11-27";
// 2026-11-26 22:40 UTC = 2026-11-27 07:40 KST
const CHECKED = new Date("2026-11-26T22:40:00Z");

async function insertProduct(
  db: TestDb,
  v: { cid: string; name: string; price: number; isRocket?: boolean; isAvailable?: boolean; lastCheckedAt?: Date | null },
) {
  const [row] = await db
    .insert(schema.products)
    .values({
      coupangProductId: v.cid,
      name: v.name,
      price: v.price,
      imageUrl: `https://mock-image.invalid/${v.cid}.jpg`,
      isRocket: v.isRocket ?? false,
      isAvailable: v.isAvailable ?? true,
      lastCheckedAt: v.lastCheckedAt === undefined ? CHECKED : v.lastCheckedAt,
    })
    .returning({ id: schema.products.id });
  return row!.id;
}

async function insertLink(db: TestDb, productId: number, n: number) {
  const [row] = await db
    .insert(schema.links)
    .values({ productId, deeplinkUrl: `https://mock-deeplink.invalid/s/${n}`, subId: "mock" })
    .returning({ id: schema.links.id });
  return row!.id;
}

describe("listDeals", () => {
  let db: TestDb;
  let earbuds: number;
  let chair: number;
  let latestEarbudsLink: number;
  let chairLink: number;

  beforeAll(async () => {
    db = await createTestDb();
    await seed(db);

    earbuds = await insertProduct(db, { cid: "900000200", name: "무선 이어폰", price: 39900, isRocket: true });
    chair = await insertProduct(db, { cid: "900000202", name: "캠핑 의자", price: 24900 });
    const soldOut = await insertProduct(db, { cid: "900000201", name: "제습기 10L", price: 189000, isAvailable: false });
    const unchecked = await insertProduct(db, { cid: "900000203", name: "점검 안 한 상품", price: 10000, lastCheckedAt: null });
    const otherDay = await insertProduct(db, { cid: "900000204", name: "어제 특가", price: 20000 });

    await insertLink(db, earbuds, 1);
    latestEarbudsLink = await insertLink(db, earbuds, 2);
    chairLink = await insertLink(db, chair, 3);
    await insertLink(db, soldOut, 4);
    await insertLink(db, unchecked, 5);

    // Inserted out of rank order on purpose.
    await db.insert(schema.deals).values([
      { dealDate: DATE, productId: chair, rank: 2, collectedAt: CHECKED },
      { dealDate: DATE, productId: soldOut, rank: 3, collectedAt: CHECKED },
      { dealDate: DATE, productId: earbuds, rank: 1, collectedAt: CHECKED },
      { dealDate: DATE, productId: unchecked, rank: 4, collectedAt: CHECKED },
      { dealDate: "2026-11-26", productId: otherDay, rank: 1, collectedAt: CHECKED },
    ]);
  });

  it("is exported from the package entry point", () => {
    expect(typeof (contentIndex as Record<string, unknown>).listDeals).toBe("function");
  });

  it("returns the deals of that date in rank order with DB prices, the latest link and the basis date", async () => {
    const deals = await listDeals(db, DATE);
    expect(deals).toEqual([
      {
        productId: earbuds,
        name: "무선 이어폰",
        price: 39900,
        imageUrl: "https://mock-image.invalid/900000200.jpg",
        isRocket: true,
        isAvailable: true,
        linkId: latestEarbudsLink,
        rank: 1,
        basisDate: "2026-11-27",
      },
      {
        productId: chair,
        name: "캠핑 의자",
        price: 24900,
        imageUrl: "https://mock-image.invalid/900000202.jpg",
        isRocket: false,
        isAvailable: true,
        linkId: chairLink,
        rank: 2,
        basisDate: "2026-11-27",
      },
    ]);
  });

  it("excludes sold-out products and products whose price was never checked", async () => {
    const names = (await listDeals(db, DATE)).map((d) => d.name);
    expect(names).not.toContain("제습기 10L");
    expect(names).not.toContain("점검 안 한 상품");
  });

  it("returns only the requested date", async () => {
    expect((await listDeals(db, "2026-11-26")).map((d) => d.name)).toEqual(["어제 특가"]);
  });

  it("returns an empty list for a date without deals", async () => {
    expect(await listDeals(db, "2026-12-01")).toEqual([]);
  });

  it("reads the price from products, so a later price check is reflected", async () => {
    await db.update(schema.products).set({ price: 35900 }).where(eq(schema.products.id, earbuds));
    const [first] = await listDeals(db, DATE);
    expect(first?.price).toBe(35900);
    await db.update(schema.products).set({ price: 39900 }).where(eq(schema.products.id, earbuds));
  });
});
