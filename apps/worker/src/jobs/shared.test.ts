// createLinks splits deeplink requests into Coupang's 20-URL batches.
import { schema } from "@repo/db";
import { beforeEach, describe, expect, it } from "vitest";
import { createSeededDb, type TestDb } from "../test-helpers";
import { createLinks } from "./shared";

function fakeDeeplink() {
  const calls: string[][] = [];
  return {
    calls,
    async deeplink(urls: string[]) {
      if (urls.length > 20) throw new Error("URL count should be less than or equal 20");
      calls.push(urls);
      return urls.map((u) => ({ originalUrl: u, shortenUrl: `https://link.invalid/${encodeURIComponent(u)}` }));
    },
  };
}

describe("createLinks", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createSeededDb();
  });

  it("sends at most 20 URLs per deeplink call and links every product", async () => {
    const products = await db
      .insert(schema.products)
      .values(Array.from({ length: 45 }, (_, i) => ({ coupangProductId: `77000${i}`, name: `상품 ${i}`, price: 1000 })))
      .returning({ id: schema.products.id });
    const items = products.map((p, i) => ({ productId: p.id, url: `https://www.coupang.com/vp/products/77000${i}` }));
    const coupang = fakeDeeplink();

    const out = await createLinks(db, coupang, items, "sub");

    expect(coupang.calls.map((c) => c.length)).toEqual([20, 20, 5]);
    expect(out.size).toBe(45);
    for (const item of items) expect(out.has(item.productId)).toBe(true);
  });

  it("makes no call for an empty list", async () => {
    const coupang = fakeDeeplink();
    expect((await createLinks(db, coupang, [], "sub")).size).toBe(0);
    expect(coupang.calls).toHaveLength(0);
  });
});
