// Inputs to draft generation. Every number here comes from the DB, never from the LLM.

export interface DraftProductInput {
  productId: number;
  name: string;
  /** KRW, integer. */
  price: number;
  isRocket: boolean;
  triedByMe: boolean;
  linkId: number | null;
  /** From products.is_available; undefined means available. */
  isAvailable?: boolean;
}

export interface DraftInput {
  topic: { id: number | null; title: string; keyword: string; categoryId: number | null };
  products: DraftProductInput[];
  /** YYYY-MM-DD, shown next to every price. */
  priceBasisDate: string;
  /** Free-form notes from the editor (own experience, comparison criteria). */
  notes?: string;
}
