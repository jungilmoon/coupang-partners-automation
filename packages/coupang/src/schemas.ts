// Response shapes. Paths and fields follow public docs and community examples;
// verify against the official docs and a real call after final approval (see docs/plan.md).
import { z } from "zod";

export const envelopeSchema = z.object({
  rCode: z.union([z.string(), z.number()]).transform(String),
  rMessage: z.string().nullish(),
  // Error answers may leave data out (e.g. { rCode: "400", rMessage: "keyword maximum length is 50" }).
  data: z.unknown().optional(),
});

export const productSchema = z.looseObject({
  productId: z.number(),
  productName: z.string(),
  productPrice: z.number(),
  // Only images returned by the API may be shown on the site.
  productImage: z.string(),
  productUrl: z.string(),
  isRocket: z.boolean(),
  isFreeShipping: z.boolean().optional(),
  categoryName: z.string().optional(),
  keyword: z.string().optional(),
  rank: z.number().optional(),
});
export type CoupangProduct = z.infer<typeof productSchema>;

export const searchDataSchema = z.object({
  landingUrl: z.string(),
  productData: z.array(productSchema),
});
export type SearchResult = z.infer<typeof searchDataSchema>;

export const productListSchema = z.array(productSchema);

export const deeplinkDataSchema = z.array(
  z.looseObject({
    originalUrl: z.string(),
    shortenUrl: z.string(),
    landingUrl: z.string().optional(),
  }),
);
export type Deeplink = z.infer<typeof deeplinkDataSchema>[number];

export const reportDataSchema = z.array(z.looseObject({ date: z.string() }));
export type ReportRow = z.infer<typeof reportDataSchema>[number];
