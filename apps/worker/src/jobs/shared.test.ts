// createLinks splits deeplink requests into Coupang's 20-URL batches.
import { schema } from "@repo/db";
import { beforeEach, describe, expect, it } from "vitest";
import { createSeededDb, type TestDb } from "../test-helpers";
import { createLinks, isTrackedPartnerUrl } from "./shared";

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

  it("stores API partner links tagged with our Sub ID as they are, without a deeplink call", async () => {
    const products = await db
      .insert(schema.products)
      .values([0, 1, 2].map((i) => ({ coupangProductId: `88000${i}`, name: `상품 ${i}`, price: 1000 })))
      .returning({ id: schema.products.id });
    const tracked = (i: number) =>
      `https://link.coupang.com/re/AFFSDP?lptag=AF1&subid=sub&pageKey=${i}&itemId=${i}&traceid=t&pt=0&slot=${i}`;
    const items = [
      { productId: products[0]!.id, url: tracked(0) },
      { productId: products[1]!.id, url: "https://www.coupang.com/vp/products/880001" },
      { productId: products[2]!.id, url: tracked(2) },
    ];
    const coupang = fakeDeeplink();

    const out = await createLinks(db, coupang, items, "sub");

    expect(coupang.calls).toEqual([["https://www.coupang.com/vp/products/880001"]]);
    expect(out.size).toBe(3);
    const rows = await db.select().from(schema.links);
    const byProduct = new Map(rows.map((r) => [r.productId, r]));
    expect(byProduct.get(products[0]!.id)!.deeplinkUrl).toBe(tracked(0));
    expect(byProduct.get(products[2]!.id)!.deeplinkUrl).toBe(tracked(2));
    expect(byProduct.get(products[0]!.id)!.subId).toBe("sub");
  });
});

describe("isTrackedPartnerUrl", () => {
  it.each([
    ["https://link.coupang.com/re/AFFSDP?lptag=AF1&subid=sub&itemId=1", true],
    ["https://link.coupang.com/re/AFFSDP?lptag=AF1&subid=other&itemId=1", false],
    ["https://link.coupang.com/re/AFFSDP?lptag=AF1&itemId=1", false],
    ["https://link.coupang.com/re/AFFSDP?subid=sub&itemId=1", false],
    ["http://link.coupang.com/re/AFFSDP?lptag=AF1&subid=sub", false],
    ["https://link.coupang.com.evil.kr/re/AFFSDP?lptag=AF1&subid=sub", false],
    ["https://www.coupang.com/vp/products/1", false],
    ["not a url", false],
  ])("%s → %s", (url, expected) => {
    expect(isTrackedPartnerUrl(url, "sub")).toBe(expected);
  });
});
