// Shared fixtures for content tests. Not exported from index.ts.
import type { GuideDraft } from "./draft-schema";
import type { DraftInput } from "./types";

/** Three products; prices are the DB values the draft must not contradict. */
export function makeInput(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    topic: { id: 7, title: "에어프라이어 고르는 법", keyword: "에어프라이어", categoryId: 1 },
    products: [
      { productId: 101, name: "에어프라이어 5L", price: 39900, isRocket: true, triedByMe: true, linkId: 201 },
      { productId: 102, name: "전기포트 1.7L", price: 31900, isRocket: false, triedByMe: false, linkId: 202 },
      { productId: 103, name: "무선 핸드블렌더", price: 48800, isRocket: true, triedByMe: false, linkId: null },
    ],
    priceBasisDate: "2026-11-25",
    ...overrides,
  };
}

/** A draft that passes every check for makeInput(): no invented numbers, no forbidden words. */
export function makeDraft(productIds: number[] = [101, 102, 103]): GuideDraft {
  return {
    title: "주방 소형가전 이렇게 고르면 후회 없습니다",
    summary: "바스켓 크기와 세척 편의성, 소음을 기준으로 살펴본 주방 소형가전 정리입니다.",
    criteria: [
      { name: "바스켓 크기", description: "가족 수에 맞는 용량인지 먼저 확인하세요." },
      { name: "세척 편의성", description: "코팅과 분리 구조가 관리 시간을 좌우합니다." },
    ],
    products: productIds.map((productId, i) => ({
      productId,
      pros: [`장점 설명 ${"가나다".charAt(i % 3)}: 조작이 직관적이고 예열이 빠른 편입니다.`],
      cons: ["본체가 커서 수납 공간을 미리 확인해야 합니다."],
      bestFor: "요리를 자주 하는 맞벌이 가정",
    })),
    comparison: {
      columns: ["용량", "세척 편의성"],
      rows: productIds.map((productId) => ({ productId, cells: ["넉넉함", "보통"] })),
    },
    faq: [{ q: "가격은 언제 기준인가요?", a: "가격 옆에 표시된 기준일의 값이며 변동될 수 있습니다." }],
  };
}
