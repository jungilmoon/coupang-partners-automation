// Structured output schema for a buying-guide draft.
// There is deliberately no price field: prices and the basis date come from the DB at render time.
import { z } from "zod";

const ProductEntry = z.strictObject({
  productId: z.number().int(),
  pros: z.array(z.string()).min(1),
  cons: z.array(z.string()).min(1),
  bestFor: z.string(),
});

export const GuideDraftSchema = z.strictObject({
  title: z.string().min(1),
  summary: z.string().min(1),
  criteria: z.array(z.strictObject({ name: z.string(), description: z.string() })).min(1),
  products: z.array(ProductEntry).min(1),
  comparison: z.strictObject({
    columns: z.array(z.string()),
    rows: z.array(z.strictObject({ productId: z.number().int(), cells: z.array(z.string()) })),
  }),
  faq: z.array(z.strictObject({ q: z.string(), a: z.string() })),
});

export type GuideDraft = z.infer<typeof GuideDraftSchema>;
