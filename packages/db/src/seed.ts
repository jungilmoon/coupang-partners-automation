// Development seed: fake data only (mock- product ids, no image URLs).
// Idempotent: truncates every table, then inserts the same rows again.
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

const PRICE_BASIS_DATE = "2026-11-25";
const MOCK_SUB_ID = "mock";

const CATEGORIES = [
  { slug: "kitchen", coupang: 1013, name: "주방", products: ["에어프라이어 5L", "전기포트 1.7L", "무선 핸드블렌더", "스테인리스 냄비 3종", "실리콘 조리도구 세트", "원두 그라인더"] },
  { slug: "baby", coupang: 1011, name: "육아", products: ["휴대용 유모차", "젖병 소독기", "아기 체온계", "기저귀 정리함", "아기 욕조", "수유 쿠션"] },
  { slug: "digital", coupang: 1016, name: "디지털", products: ["무선 이어폰", "보조배터리 20000mAh", "기계식 키보드", "USB-C 멀티허브", "웹캠 FHD", "모니터 받침대"] },
  { slug: "camping", coupang: 1017, name: "캠핑", products: ["원터치 텐트 4인용", "캠핑 의자", "LED 랜턴", "아이스박스 25L", "캠핑 테이블", "침낭 동계용"] },
  { slug: "living", coupang: 1014, name: "생활", products: ["무선 청소기", "제습기 10L", "가습기 4L", "전기요", "빨래 건조대", "멀티탭 6구"] },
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

export async function seed<T extends PgQueryResultHKT>(
  db: PgDatabase<T, typeof schema>,
  { now = new Date() }: { now?: Date } = {},
): Promise<void> {
  await (db as unknown as AnyDb).transaction(async (tx) => {
    await tx.execute(sql`
      truncate table clicks, deals, report_orders, post_products, posts, links, product_prices, products, api_cache,
        topics, topic_keywords, categories, prompts, report_daily, api_usage, jobs, settings, video_references, videos, automation_decisions
      restart identity cascade
    `);
    // admins is not truncated: re-seeding must not lock the operator out of /admin.
    await tx.insert(schema.settings).values({ id: 1 });

    const categoryRows = await tx
      .insert(schema.categories)
      // Fake Coupang category ids (mock mode serves the same best-category fixture for any id).
      .values(CATEGORIES.map(({ slug, name, coupang }) => ({ slug, name, coupangCategoryId: String(coupang) })))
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
        { title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryId: categoryIdBySlug.get("kitchen")!, source: "best", status: "approved", score: 0.82, baseScore: 0.82 },
        { title: "동계 캠핑 준비물", keyword: "동계 캠핑", categoryId: categoryIdBySlug.get("camping")!, source: "season", status: "approved", score: 0.77, baseScore: 0.77 },
        { title: "무선 이어폰 고르는 법", keyword: "무선 이어폰", categoryId: categoryIdBySlug.get("digital")!, source: "performance", status: "approved", score: 0.71, baseScore: 0.71 },
        { title: "제습기 고르는 법", keyword: "제습기", categoryId: categoryIdBySlug.get("living")!, source: "season", status: "pending", score: 0.64, baseScore: 0.64 },
        { title: "휴대용 유모차 비교", keyword: "휴대용 유모차", categoryId: categoryIdBySlug.get("baby")!, source: "manual", status: "held", score: 0.4, baseScore: 0.4 },
        // Step 8 demo: one pending topic per category with the same base score, so rescoring by
        // category performance visibly reorders them (the kitchen one rises to the top).
        ...DEMO_TOPICS.map((t) => ({
          title: `${t.keyword} 고르는 법`,
          keyword: t.keyword,
          categoryId: categoryIdBySlug.get(t.category)!,
          source: "manual" as const,
          status: "pending" as const,
          score: DEMO_BASE_SCORE,
          baseScore: DEMO_BASE_SCORE,
        })),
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
      const categoryId = categoryIdBySlug.get(def.category)!;
      const picks = productRows.filter((p) => p.categoryId === categoryId).slice(0, 5);
      const body = seedBody(def.slug, def.title, picks.map((p) => p.id));
      const [post] = await tx
        .insert(schema.posts)
        .values({
          type: "guide",
          slug: def.slug,
          title: def.title,
          categoryId: categoryIdBySlug.get(def.category)!,
          topicId: topicRows[def.topic]!.id,
          bodyJson: body,
          status: def.status,
          publishedAt: def.status === "published" ? new Date(`${PRICE_BASIS_DATE}T10:00:00+09:00`) : null,
          priceBasisDate: PRICE_BASIS_DATE,
          llmModel: "seed",
          promptVersion: 1,
        })
        .returning();

      await tx.insert(schema.postProducts).values(
        picks.map((p, i) => ({
          postId: post!.id,
          productId: p.id,
          linkId: linkIdByProductId.get(p.id)!,
          rank: i + 1,
          pros: body.products[i]!.pros,
          cons: body.products[i]!.cons,
        })),
      );
    }

    await seedDemoPerformance(tx, { now, productRows, linkIdByProductId, categoryIdBySlug });
  });
}

const DEMO_BASE_SCORE = 0.5;
const DEMO_TOPICS = [
  { keyword: "커피 머신", category: "kitchen" },
  { keyword: "아기 띠", category: "baby" },
  { keyword: "태블릿 거치대", category: "digital" },
  { keyword: "캠핑 매트", category: "camping" },
  { keyword: "로봇 청소기", category: "living" },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const REFERRERS = ["https://www.google.com/search", "https://search.naver.com/search.naver", null] as const;

/**
 * Fake reader clicks and Coupang order rows for the 13 KST days before `now` (step 8 demo).
 * Kitchen (the published air-fryer guide) performs best; one camping link gets clicks outside posts.
 * Deterministic for a given `now`.
 */
async function seedDemoPerformance(
  tx: AnyDb,
  {
    now,
    productRows,
    linkIdByProductId,
    categoryIdBySlug,
  }: {
    now: Date;
    productRows: { id: number; coupangProductId: string; price: number; categoryId: number | null }[];
    linkIdByProductId: Map<number, number>;
    categoryIdBySlug: Map<string, number>;
  },
) {
  const [fryerPost] = await tx.select({ id: schema.posts.id }).from(schema.posts).where(sql`${schema.posts.slug} = 'air-fryer-guide'`);
  const kitchen = productRows.filter((p) => p.categoryId === categoryIdBySlug.get("kitchen")).slice(0, 5);
  const camping = productRows.find((p) => p.categoryId === categoryIdBySlug.get("camping"))!;
  const todayKst = new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

  const clickRows: (typeof schema.clicks.$inferInsert)[] = [];
  const orderRows: (typeof schema.reportOrders.$inferInsert)[] = [];
  for (let i = 1; i <= 13; i++) {
    const day = new Date(Date.parse(`${todayKst}T00:00:00Z`) - i * DAY_MS).toISOString().slice(0, 10);
    const noonKst = Date.parse(`${day}T03:00:00Z`); // 12:00 KST
    const n = 3 + (i % 4);
    for (let k = 0; k < n; k++) {
      const product = kitchen[(i + k) % kitchen.length]!;
      clickRows.push({
        linkId: linkIdByProductId.get(product.id)!,
        postId: fryerPost?.id ?? null,
        referrer: REFERRERS[(i + k) % REFERRERS.length],
        clickedAt: new Date(noonKst + k * 7 * 60_000),
      });
    }
    if (i % 2 === 0) {
      // A click from a category page (no post).
      clickRows.push({ linkId: linkIdByProductId.get(camping.id)!, postId: null, referrer: null, clickedAt: new Date(noonKst + 3_600_000) });
    }
    if (i % 3 === 1) {
      const p = kitchen[i % kitchen.length]!;
      orderRows.push({
        date: day,
        subId: "mock",
        coupangProductId: p.coupangProductId,
        productName: null,
        quantity: 1,
        gmv: p.price,
        commission: Math.round(p.price * 0.03),
      });
    }
  }
  if (clickRows.length) await tx.insert(schema.clicks).values(clickRows);
  if (orderRows.length) await tx.insert(schema.reportOrders).values(orderRows);

  const daily = new Map<string, { clicks: number; orders: number; commission: number }>();
  const dayOf = (d: Date) => new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
  const acc = (d: string) => {
    if (!daily.has(d)) daily.set(d, { clicks: 0, orders: 0, commission: 0 });
    return daily.get(d)!;
  };
  for (const c of clickRows) acc(dayOf(c.clickedAt!)).clicks++;
  for (const o of orderRows) {
    const a = acc(o.date);
    a.orders += o.quantity ?? 0;
    a.commission += o.commission ?? 0;
  }
  if (daily.size) {
    await tx.insert(schema.reportDaily).values([...daily].map(([date, v]) => ({ date, subId: "mock", ...v, cancels: 0 })));
  }
}

type SeedProduct = { pros: string[]; cons: string[]; bestFor: string };
type SeedText = {
  summary: string;
  criteria: { name: string; description: string }[];
  products: SeedProduct[];
  columns: string[];
  cells: string[][];
  faq: { q: string; a: string }[];
};

// Hand-written guide bodies in the step-4 GuideDraft shape (no prices: those come from the DB).
// winter-camping-guide deliberately quotes a wrong price so the numbers check locks its approval.
const SEED_TEXT: Record<string, SeedText> = {
  "air-fryer-guide": {
    summary: "에어프라이어를 처음 사는 분을 위해 바스켓 크기, 세척 방법, 놓을 자리를 기준으로 주방 소형 가전을 묶어 살펴봤습니다.",
    criteria: [
      { name: "바스켓 크기", description: "한 번에 굽는 양을 떠올려 보세요. 식구 수가 많으면 넉넉한 바스켓이 편합니다." },
      { name: "세척 편의", description: "바스켓 코팅과 분리 여부를 확인하세요. 매일 쓰는 기기는 씻기 쉬워야 오래 씁니다." },
      { name: "놓을 자리", description: "조리대 높이와 콘센트 위치를 먼저 재 두면 설치가 수월합니다." },
    ],
    products: [
      { pros: ["직접 써 보니 냉동 감자튀김이 고르게 익었습니다.", "바스켓이 분리돼 씻기 편합니다."], cons: ["작동 소리가 조용한 편은 아닙니다."], bestFor: "간편식을 자주 데우는 맞벌이 가정" },
      { pros: ["물이 빨리 끓어 아침 차 준비가 빠릅니다.", "손잡이가 단단합니다."], cons: ["뚜껑 안쪽 물때를 자주 닦아야 합니다."], bestFor: "차와 커피를 즐기는 분" },
      { pros: ["무선이라 싱크대 근처에서도 쓰기 좋습니다."], cons: ["충전 시간을 미리 확인해야 합니다.", "단단한 재료는 오래 갈아야 합니다."], bestFor: "이유식이나 수프를 만드는 분" },
      { pros: ["크기가 다른 냄비가 함께 와서 요리 폭이 넓어집니다."], cons: ["수납 공간을 꽤 차지합니다."], bestFor: "자취를 시작해 냄비가 하나도 없는 분" },
      { pros: ["코팅 팬을 긁지 않습니다.", "열에 강한 소재입니다."], cons: ["기름 얼룩이 남으면 색이 변할 수 있습니다."], bestFor: "코팅 팬을 아껴 쓰고 싶은 분" },
    ],
    columns: ["쓰임새", "세척"],
    cells: [["굽기·데우기", "바스켓 분리"], ["물 끓이기", "내부 닦기"], ["갈기·섞기", "날 분리 확인"], ["끓이기·조리기", "일반 세척"], ["뒤집기·볶기", "식기세척기 확인"]],
    faq: [
      { q: "에어프라이어에 종이 호일을 써도 되나요?", a: "제품 설명서에서 허용 여부를 확인하세요. 열선에 닿지 않게 쓰는 것이 기본입니다." },
      { q: "냄새가 나는데 정상인가요?", a: "처음 몇 번은 빈 상태로 돌려 길들이는 경우가 많습니다. 설명서 안내를 따르세요." },
    ],
  },
  "winter-camping-guide": {
    summary: "추운 계절 캠핑에서 체온을 지키는 장비를 중심으로, 설치 난이도와 짐 부피를 함께 비교했습니다.",
    criteria: [
      { name: "설치 시간", description: "해가 짧은 겨울에는 빨리 치고 걷는 장비가 안전합니다." },
      { name: "보온", description: "바닥 냉기를 막는 구성이 체감 온도를 크게 바꿉니다." },
      { name: "짐 부피", description: "차 트렁크에 함께 실을 장비를 미리 펼쳐 보고 고르세요." },
    ],
    products: [
      { pros: ["펼치기만 하면 서는 구조라 손이 덜 갑니다.", "지금 9,900원이면 살 수 있어 부담이 없습니다."], cons: ["접을 때 요령이 필요합니다."], bestFor: "캠핑을 막 시작한 가족" },
      { pros: ["앉는 높이가 편안합니다."], cons: ["바람이 강한 날에는 흔들릴 수 있습니다.", "등받이 각도가 고정입니다."], bestFor: "불멍을 오래 즐기는 분" },
      { pros: ["텐트 안을 은은하게 밝혀 줍니다."], cons: ["추운 곳에서는 배터리가 빨리 닳을 수 있습니다."], bestFor: "밤에 텐트 안에서 책을 읽는 분" },
      { pros: ["음식과 음료를 한곳에 보관할 수 있습니다."], cons: ["빈 상태에서도 부피가 큽니다."], bestFor: "여러 끼를 직접 해 먹는 일정" },
      { pros: ["접으면 얇아져 트렁크 틈에 들어갑니다."], cons: ["상판에 뜨거운 냄비를 바로 올리지 마세요."], bestFor: "짐을 줄이고 싶은 차박 캠퍼" },
    ],
    columns: ["역할", "설치"],
    cells: [["잠자리", "펼치기"], ["휴식", "다리 펴기"], ["조명", "걸기"], ["보관", "바로 사용"], ["식사", "다리 펴기"]],
    faq: [
      { q: "겨울 캠핑에서 가장 먼저 챙길 것은?", a: "바닥 냉기를 막는 매트와 침낭입니다. 일정 전에 최저 기온을 꼭 확인하세요." },
      { q: "텐트 안에서 난로를 써도 되나요?", a: "일산화탄소 위험이 있어 환기와 경보기가 필수입니다. 제품 안전 수칙을 따르세요." },
    ],
  },
  "wireless-earbuds-guide": {
    summary: "출퇴근길 음악부터 재택 화상 회의까지, 책상과 가방에서 함께 쓰는 디지털 소품을 쓰임새별로 정리했습니다.",
    criteria: [
      { name: "연결 기기", description: "휴대폰, 노트북, 태블릿 중 무엇과 주로 연결할지 정하면 고를 범위가 줄어듭니다." },
      { name: "휴대와 거치", description: "가방에 넣어 다닐지 책상 위에 둘지에 따라 알맞은 형태가 다릅니다." },
      { name: "단자 호환", description: "노트북 단자 종류를 먼저 확인하세요. 맞지 않으면 변환 젠더가 필요합니다." },
    ],
    products: [
      { pros: ["직접 써 보니 지하철에서도 연결이 안정적이었습니다.", "케이스가 작아 주머니에 들어갑니다."], cons: ["귀 모양에 따라 착용감이 다릅니다."], bestFor: "대중교통으로 출퇴근하는 분" },
      { pros: ["상품명 기준 용량이 넉넉해 여행용으로 든든합니다."], cons: ["무게감이 있어 가벼운 가방에는 부담입니다."], bestFor: "외출이 긴 날이 많은 분" },
      { pros: ["타건감이 분명해 오래 타이핑할 때 손이 덜 피곤합니다."], cons: ["조용한 사무실에서는 소리가 신경 쓰일 수 있습니다."], bestFor: "글을 많이 쓰는 재택 근무자" },
      { pros: ["노트북 하나에 모니터와 충전기를 함께 연결할 수 있습니다."], cons: ["지원 해상도는 상세 페이지에서 확인해야 합니다."], bestFor: "단자가 부족한 얇은 노트북 사용자" },
      { pros: ["노트북 내장 카메라보다 화면이 선명합니다."], cons: ["마이크 품질은 따로 확인해야 합니다."], bestFor: "화상 회의가 잦은 분" },
    ],
    columns: ["쓰는 곳", "연결"],
    cells: [["이동 중", "블루투스"], ["가방", "케이블 충전"], ["책상", "유선·무선 확인"], ["책상", "USB-C"], ["책상", "USB"]],
    faq: [
      { q: "노트북에 USB-C 단자가 없으면 어떻게 하나요?", a: "변환 어댑터를 쓰거나 다른 단자를 지원하는 허브를 고르세요." },
      { q: "보조배터리를 비행기에 가져갈 수 있나요?", a: "항공사마다 기준이 다르니 탑승 전에 항공사 안내를 확인하세요." },
    ],
  },
};

function seedBody(slug: string, title: string, productIds: number[]) {
  const t = SEED_TEXT[slug];
  if (!t) throw new Error(`No seed text for ${slug}`);
  return {
    title,
    summary: t.summary,
    criteria: t.criteria,
    products: productIds.map((productId, i) => ({ productId, ...t.products[i]! })),
    comparison: { columns: t.columns, rows: productIds.map((productId, i) => ({ productId, cells: t.cells[i]! })) },
    faq: t.faq,
  };
}
