// Step 9-2: a post built from manually entered products goes through the normal draft job.
import { addManualProduct, createCategory, createManualPost, loadDraftForReview } from "@repo/content";
import { describe, expect, it } from "vitest";
import { NOW, apiUsageCount, createTestDb, fakeLlm, makeDeps, postById } from "../test-helpers";
import { ensureDefaultPrompts } from "../prompts";
import { runGenerateDrafts } from "./index";

describe("manual products → draft job", () => {
  it("writes a draft for a manual post without calling Coupang", async () => {
    const db = await createTestDb(); // unseeded, like production
    await ensureDefaultPrompts(db);
    const { id: categoryId } = await createCategory(db, { name: "주방가전", slug: "kitchen-appliances" });
    const products = [];
    for (const [i, name] of ["에어프라이어 5.5L 바스켓형", "오븐형 에어프라이어 12L", "미니 에어프라이어 2L"].entries()) {
      products.push(
        await addManualProduct(db, {
          categoryId,
          productUrl: `https://www.coupang.com/vp/products/${1000 + i}`,
          partnersUrl: `https://link.coupang.com/a/abc${i}`,
          name,
          price: 39900 + i * 10000,
          isRocket: i === 0,
          now: NOW,
        }),
      );
    }
    const { postId } = await createManualPost(db, {
      title: "에어프라이어 고르는 법",
      categoryId,
      productIds: products.map((p) => p.productId),
      now: NOW,
    });

    const llm = fakeLlm();
    const detail = await runGenerateDrafts(makeDeps(db, { llm }), { postId });

    expect(detail).toMatchObject({ generated: 1, failed: 0 });
    expect(llm.calls[0]).toContain("에어프라이어 5.5L 바스켓형");
    const post = await postById(db, postId);
    expect(post.status).toBe("in_review");
    expect(post.priceBasisDate).toBe("2026-11-27");
    const view = await loadDraftForReview(db, postId, { now: NOW });
    expect(view?.draft).toBeTruthy();
    expect(await apiUsageCount(db, { provider: "coupang" })).toBe(0);
    expect(await apiUsageCount(db, { provider: "coupang-mock" })).toBe(0);
  }, 30_000); // builds an unseeded PGlite DB and runs migrations inside the test
});
