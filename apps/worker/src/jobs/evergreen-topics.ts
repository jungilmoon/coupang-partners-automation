// Evergreen guide keywords for the 08:00 topic suggestions: generic product types people search
// all year. Used after the season calendar and the Coupang best sellers, so the job never ends a
// day with zero topics. No Coupang call: these are plain keywords. A keyword goes to our category
// linked to `coupang` (best-category id), else to the category with `category` as slug.

type Entry = { keyword: string; coupang: number | null; category: string };

// Every group has the same length, so the round-robin below alternates categories evenly.
const GROUPS: readonly (readonly Entry[])[] = [
  group(1016, "home-appliances", ["무선청소기", "로봇청소기", "헤어드라이어", "전기면도기"]),
  group(1013, "kitchenware", ["프라이팬", "칼 세트", "밀폐용기", "도마"]),
  group(1014, "household", ["세탁세제", "섬유유연제", "두루마리 화장지", "물티슈"]),
  group(null, "kitchen-appliances", ["전기밥솥", "커피머신", "블렌더", "전자레인지"]),
  group(1010, "beauty", ["선크림", "클렌징폼", "수분크림", "샴푸"]),
  group(1024, "health-supplements", ["유산균", "종합비타민", "오메가3", "단백질 보충제"]),
  group(1012, "food", ["닭가슴살", "견과류", "캡슐커피", "생수"]),
  group(1011, "baby", ["기저귀", "아기 물티슈", "젖병", "유아 카시트"]),
  group(1029, "pet", ["고양이 모래", "강아지 사료", "배변패드", "캣타워"]),
  group(1017, "camping-leisure", ["캠핑 의자", "요가매트", "폼롤러", "등산 배낭"]),
  group(1018, "car", ["차량용 청소기", "블랙박스", "차량용 방향제", "차량용 휴대폰 거치대"]),
  group(1015, "home-interior", ["수납장", "행거", "암막커튼", "러그"]),
  group(1021, "office", ["모니터 받침대", "사무용 의자", "책상 정리함", "북스탠드"]),
  group(1020, "toys-hobby", ["보드게임", "직소퍼즐", "블록 장난감", "색연필 세트"]),
  group(null, "digital", ["무선 마우스", "블루투스 스피커", "USB 허브", "노트북 거치대"]),
  group(null, "cleaning", ["물걸레 청소포", "욕실 세정제", "정전기 먼지떨이", "곰팡이 제거제"]),
];

function group(coupang: number | null, category: string, keywords: string[]): Entry[] {
  return keywords.map((keyword) => ({ keyword, coupang, category }));
}

/** Round-robin over the groups: one keyword of each category in turn. */
export const EVERGREEN_TOPICS: readonly Entry[] = Object.freeze(
  Array.from({ length: Math.max(...GROUPS.map((g) => g.length)) }, (_, i) => GROUPS.map((g) => g[i]).filter((e): e is Entry => e !== undefined)).flat(),
);
