// Default evergreen guide keywords for the 08:00 topic suggestions (installed into `topic_keywords`
// once, then edited in /admin/topics/keywords): generic product types people search
// all year. Used after the season calendar and the Coupang best sellers, so the job never ends a
// day with zero topics. No Coupang call: these are plain keywords. A keyword goes to our category
// linked to `coupang` (best-category id), else to the category with `category` as slug.

type Entry = { keyword: string; coupang: number | null; category: string };

// Every group has the same length, so the round-robin below alternates categories evenly.
// 2026-12-21 (operator): cheap everyday idea products (mostly under TOPIC_PRICE_MAX), not appliances.
const GROUPS: readonly (readonly Entry[])[] = [
  group(1016, "home-appliances", ["멀티탭", "LED 센서등", "전동 거품기", "고속 충전 케이블"]),
  group(1013, "kitchenware", ["실리콘 뚜껑", "주방 집게", "채칼", "밀폐용기"]),
  group(1014, "household", ["세탁망", "논슬립 옷걸이", "수세미", "배수구 거름망"]),
  group(null, "kitchen-appliances", ["계란 쿠커", "미니 와플 메이커", "전동 후추 그라인더", "무선 우유 거품기"]),
  group(1010, "beauty", ["손톱깎이 세트", "헤어 롤", "클렌징 브러시", "속눈썹 고데기"]),
  group(1024, "health-supplements", ["마사지 볼", "손목 보호대", "지압 슬리퍼", "알약 케이스"]),
  group(1012, "food", ["드립백 커피", "곤약 젤리", "누룽지", "견과류"]),
  group(1011, "baby", ["유아 식판", "콘센트 안전 커버", "모서리 보호대", "아기 빨대컵"]),
  group(1029, "pet", ["고양이 낚싯대", "배변봉투", "반려동물 빗", "자동 급수기"]),
  group(1017, "camping-leisure", ["요가매트", "폼롤러", "줄넘기", "아령"]),
  group(1018, "car", ["차량용 휴대폰 거치대", "차량용 쓰레기통", "차량 틈새 수납함", "차량용 방향제"]),
  group(1015, "home-interior", ["압축봉", "무타공 선반", "도어 훅", "수납 바구니"]),
  group(1021, "office", ["모니터 받침대", "케이블 정리함", "노트북 거치대", "북스탠드"]),
  group(1020, "toys-hobby", ["보드게임", "직소퍼즐", "색연필 세트", "팝잇"]),
  group(null, "digital", ["무선 마우스", "USB 허브", "케이블 정리 클립", "스마트폰 거치대"]),
  group(null, "cleaning", ["물걸레 청소포", "욕실 세정제", "정전기 먼지떨이", "곰팡이 제거제"]),
  group(null, "bathroom", ["샤워기 헤드", "욕실 선반", "규조토 발매트", "칫솔 거치대"]),
  group(null, "idea-products", ["자동 비누 디스펜서", "실리콘 냄비 받침", "접이식 바구니", "전동 양념통"]),
  group(null, "single-living", ["미니 빨래 건조대", "소형 쓰레기통", "1인용 전기냄비", "원룸 수납 선반"]),
];

function group(coupang: number | null, category: string, keywords: string[]): Entry[] {
  return keywords.map((keyword) => ({ keyword, coupang, category }));
}

/** Round-robin over the groups: one keyword of each category in turn. */
export const EVERGREEN_TOPICS: readonly Entry[] = Object.freeze(
  Array.from({ length: Math.max(...GROUPS.map((g) => g.length)) }, (_, i) => GROUPS.map((g) => g[i]).filter((e): e is Entry => e !== undefined)).flat(),
);
