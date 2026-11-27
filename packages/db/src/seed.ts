// Development seed: fake data only (mock- product ids, no image URLs).
// Idempotent: truncates every table, then inserts the same rows again.
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

const PRICE_BASIS_DATE = "2026-11-25";
const MOCK_SUB_ID = "mock";

const CATEGORIES = [
  { slug: "kitchen", name: "주방", products: ["에어프라이어 5L", "전기포트 1.7L", "무선 핸드블렌더", "스테인리스 냄비 3종", "실리콘 조리도구 세트", "원두 그라인더"] },
  { slug: "baby", name: "육아", products: ["휴대용 유모차", "젖병 소독기", "아기 체온계", "기저귀 정리함", "아기 욕조", "수유 쿠션"] },
  { slug: "digital", name: "디지털", products: ["무선 이어폰", "보조배터리 20000mAh", "기계식 키보드", "USB-C 멀티허브", "웹캠 FHD", "모니터 받침대"] },
  { slug: "camping", name: "캠핑", products: ["원터치 텐트 4인용", "캠핑 의자", "LED 랜턴", "아이스박스 25L", "캠핑 테이블", "침낭 동계용"] },
  { slug: "living", name: "생활", products: ["무선 청소기", "제습기 10L", "가습기 4L", "전기요", "빨래 건조대", "멀티탭 6구"] },
] as const;

export const SEED_COUNTS = {
  categories: CATEGORIES.length,
  products: CATEGORIES.reduce((n, c) => n + c.products.length, 0),
  posts: 3,
} as const;

/** Deterministic fake price in KRW, rounded to 100. */
function fakePrice(categoryIndex: number, productIndex: number): number {
  return (15_000 + categoryIndex * 23_000 + productIndex * 17_900) - ((categoryIndex + productIndex) % 3) * 1_000;
}

// Guide prompt v1 lives with the content package; review/deal prompts come with their own steps.
const GUIDE_PROMPT_V1 = readFileSync(
  new URL("../../content/src/prompts/guide.v1.md", import.meta.url),
  "utf8",
);

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export async function seed<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>): Promise<void> {
  await (db as unknown as AnyDb).transaction(async (tx) => {
    await tx.execute(sql`
      truncate table clicks, post_products, posts, links, product_prices, products, api_cache,
        topics, categories, prompts, report_daily, api_usage, jobs, admins
      restart identity cascade
    `);

    const categoryRows = await tx
      .insert(schema.categories)
      .values(CATEGORIES.map(({ slug, name }) => ({ slug, name })))
      .returning();
    const categoryIdBySlug = new Map(categoryRows.map((c) => [c.slug, c.id]));

    const productValues = CATEGORIES.flatMap((c, ci) =>
      c.products.map((name, pi) => ({
        coupangProductId: `mock-${c.slug}-${pi + 1}`,
        name,
        price: fakePrice(ci, pi),
        imageUrl: null,
        isRocket: pi % 2 === 0,
        categoryId: categoryIdBySlug.get(c.slug)!,
        lastCheckedAt: new Date(`${PRICE_BASIS_DATE}T09:00:00+09:00`),
        triedByMe: pi === 0,
      })),
    );
    const productRows = await tx.insert(schema.products).values(productValues).returning();

    await tx.insert(schema.productPrices).values(
      productRows.map((p) => ({
        productId: p.id,
        price: p.price,
        checkedAt: new Date(`${PRICE_BASIS_DATE}T09:00:00+09:00`),
      })),
    );

    const linkRows = await tx
      .insert(schema.links)
      .values(
        productRows.map((p) => ({
          productId: p.id,
          // .invalid TLD (RFC 2606): obviously fake, never resolves to a real Coupang link.
          deeplinkUrl: `https://mock-deeplink.invalid/${p.coupangProductId}`,
          subId: MOCK_SUB_ID,
        })),
      )
      .returning();
    const linkIdByProductId = new Map(linkRows.map((l) => [l.productId, l.id]));

    const topicRows = await tx
      .insert(schema.topics)
      .values([
        { title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryId: categoryIdBySlug.get("kitchen")!, source: "best", status: "approved", score: 0.82 },
        { title: "동계 캠핑 준비물", keyword: "동계 캠핑", categoryId: categoryIdBySlug.get("camping")!, source: "season", status: "approved", score: 0.77 },
        { title: "무선 이어폰 고르는 법", keyword: "무선 이어폰", categoryId: categoryIdBySlug.get("digital")!, source: "performance", status: "approved", score: 0.71 },
        { title: "제습기 고르는 법", keyword: "제습기", categoryId: categoryIdBySlug.get("living")!, source: "season", status: "pending", score: 0.64 },
        { title: "휴대용 유모차 비교", keyword: "휴대용 유모차", categoryId: categoryIdBySlug.get("baby")!, source: "manual", status: "held", score: 0.4 },
      ])
      .returning();

    await tx.insert(schema.prompts).values([
      { postType: "guide", version: 1, body: GUIDE_PROMPT_V1, isActive: true },
      { postType: "review", version: 1, body: "단일 상품 리뷰 프롬프트 (4단계에서 작성)", isActive: true },
      { postType: "deal", version: 1, body: "특가 소식 프롬프트 (4단계에서 작성)", isActive: true },
    ]);

    // Body holds no prices or specs: templates render numbers from products at price_basis_date.
    const postDefs = [
      { slug: "air-fryer-guide", topic: 0, category: "kitchen", status: "published" as const, title: "에어프라이어 고르는 법과 추천 5선" },
      { slug: "winter-camping-guide", topic: 1, category: "camping", status: "in_review" as const, title: "동계 캠핑 준비물 고르는 법과 추천 5선" },
      { slug: "wireless-earbuds-guide", topic: 2, category: "digital", status: "draft" as const, title: "무선 이어폰 고르는 법과 추천 5선" },
    ];

    for (const def of postDefs) {
      const [post] = await tx
        .insert(schema.posts)
        .values({
          type: "guide",
          slug: def.slug,
          title: def.title,
          categoryId: categoryIdBySlug.get(def.category)!,
          topicId: topicRows[def.topic]!.id,
          bodyJson: {
            summary: `${def.title} (시드 데이터)`,
            criteria: ["용량과 크기", "관리 편의성", "소음과 전력"],
            faq: [{ q: "가격은 언제 기준인가요?", a: "가격 옆에 표시된 기준일의 값입니다." }],
          },
          status: def.status,
          publishedAt: def.status === "published" ? new Date(`${PRICE_BASIS_DATE}T10:00:00+09:00`) : null,
          priceBasisDate: PRICE_BASIS_DATE,
          llmModel: "seed",
          promptVersion: 1,
        })
        .returning();

      const categoryId = categoryIdBySlug.get(def.category)!;
      const picks = productRows.filter((p) => p.categoryId === categoryId).slice(0, 5);
      await tx.insert(schema.postProducts).values(
        picks.map((p, i) => ({
          postId: post!.id,
          productId: p.id,
          linkId: linkIdByProductId.get(p.id)!,
          rank: i + 1,
          pros: ["시드 장점"],
          cons: ["시드 단점"],
        })),
      );
    }
  });
}
