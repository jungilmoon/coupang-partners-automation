import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GuideDraftSchema } from "./draft-schema";
import { makeDraft } from "./test-fixtures";

describe("GuideDraftSchema", () => {
  it("accepts a complete guide draft", () => {
    const draft = makeDraft();
    expect(GuideDraftSchema.parse(draft)).toEqual(draft);
  });

  it("accepts empty comparison and faq lists", () => {
    const draft = { ...makeDraft(), comparison: { columns: [], rows: [] }, faq: [] };
    expect(GuideDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("rejects a product with a price field (prices come only from the DB)", () => {
    const draft = makeDraft();
    const withPrice = { ...draft, products: [{ ...draft.products[0]!, price: 29900 }, ...draft.products.slice(1)] };
    expect(GuideDraftSchema.safeParse(withPrice).success).toBe(false);
  });

  it("has no price field anywhere in its JSON schema", () => {
    const json = JSON.stringify(z.toJSONSchema(GuideDraftSchema));
    expect(json.toLowerCase()).not.toContain("price");
  });

  it("rejects unknown top-level keys", () => {
    expect(GuideDraftSchema.safeParse({ ...makeDraft(), extra: "x" }).success).toBe(false);
  });

  it("rejects unknown keys in nested objects", () => {
    const draft = makeDraft();
    const bad = { ...draft, criteria: [{ ...draft.criteria[0]!, weight: 3 }] };
    expect(GuideDraftSchema.safeParse(bad).success).toBe(false);
    const badFaq = { ...draft, faq: [{ q: "질문", a: "답", source: "x" }] };
    expect(GuideDraftSchema.safeParse(badFaq).success).toBe(false);
    const badRow = { ...draft, comparison: { columns: [], rows: [{ productId: 101, cells: [], price: 1 }] } };
    expect(GuideDraftSchema.safeParse(badRow).success).toBe(false);
  });

  it("rejects an empty title or summary", () => {
    expect(GuideDraftSchema.safeParse({ ...makeDraft(), title: "" }).success).toBe(false);
    expect(GuideDraftSchema.safeParse({ ...makeDraft(), summary: "" }).success).toBe(false);
  });

  it("requires at least one criterion and one product", () => {
    expect(GuideDraftSchema.safeParse({ ...makeDraft(), criteria: [] }).success).toBe(false);
    expect(GuideDraftSchema.safeParse({ ...makeDraft(), products: [] }).success).toBe(false);
  });

  it("requires at least one pro and one con per product", () => {
    const draft = makeDraft();
    const noPros = { ...draft, products: [{ ...draft.products[0]!, pros: [] }] };
    const noCons = { ...draft, products: [{ ...draft.products[0]!, cons: [] }] };
    expect(GuideDraftSchema.safeParse(noPros).success).toBe(false);
    expect(GuideDraftSchema.safeParse(noCons).success).toBe(false);
  });

  it("requires integer product ids", () => {
    const draft = makeDraft();
    const bad = { ...draft, products: [{ ...draft.products[0]!, productId: 1.5 }] };
    expect(GuideDraftSchema.safeParse(bad).success).toBe(false);
    const str = { ...draft, products: [{ ...draft.products[0]!, productId: "101" }] };
    expect(GuideDraftSchema.safeParse(str).success).toBe(false);
  });

  it("rejects missing required fields", () => {
    const noFaq: Record<string, unknown> = { ...makeDraft() };
    delete noFaq.faq;
    expect(GuideDraftSchema.safeParse(noFaq).success).toBe(false);
    const draft = makeDraft();
    const noBestFor: Record<string, unknown> = { ...draft.products[0]! };
    delete noBestFor.bestFor;
    expect(GuideDraftSchema.safeParse({ ...draft, products: [noBestFor] }).success).toBe(false);
  });
});
