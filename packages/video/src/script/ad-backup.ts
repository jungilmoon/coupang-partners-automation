// Ready-made ad scripts (2027-01-01 operator decision: no video may fail for want of a script). Used when
// Claude cannot be reached or its scripts are refused. Each is a story about not knowing what to pick, so it
// is true of any product: nothing is claimed about what the product does. No LLM call. They go through the
// same checks as every ad script.
import {
  AD_BACKUP_MODEL,
  AD_SCENES,
  AD_SHOT_STEPS,
  VideoScriptError,
  adScriptIssues,
  sayableName,
  similarity,
  validateVideoScript,
  type VideoScript,
  type VideoScriptInput,
} from "@repo/content";

type Line = [narration: string, caption: string];
type Shot = { queries: string[]; show: string[]; picture: string };
interface Story {
  hook: string;
  /** hook, worse, problem, useStart, use */
  lines: [Line, Line, Line, Line, Line];
  reveal: (name: string) => string;
  feature: Line;
  shots: [Shot, Shot, Shot, Shot, Shot];
}

const PHONE: Shot = { queries: ["scrolling phone", "using smartphone", "phone hand"], show: ["phone/smartphone"], picture: "Close view of a hand holding a plain smartphone over a wooden table at home" };
const SOFA: Shot = { queries: ["phone sofa", "person couch phone", "relaxing couch"], show: ["phone/smartphone/couch/sofa"], picture: "A plain smartphone lying on a grey sofa next to a soft cushion at home" };
const LAPTOP: Shot = { queries: ["browsing laptop", "typing laptop", "laptop desk"], show: ["laptop/computer"], picture: "An open plain laptop on a tidy wooden desk next to a cup of coffee" };
const TIRED: Shot = { queries: ["tired laptop", "stressed computer", "rubbing eyes"], show: ["person/man/woman"], picture: "An open laptop late at night on a desk with a dim lamp and crumpled paper around it" };
const CLOCK: Shot = { queries: ["clock ticking", "wall clock", "clock time"], show: ["clock/watch"], picture: "A plain round wall clock on a white wall in soft evening light at home" };
const NOTE: Shot = { queries: ["writing notebook", "writing list", "pen paper"], show: ["notebook/paper/pen"], picture: "A hand holding a pen over an open blank notebook on a wooden desk" };
const COFFEE: Shot = { queries: ["drinking coffee home", "coffee morning", "coffee cup"], show: ["coffee/cup/mug"], picture: "A warm cup of coffee on a wooden table by a bright window in the morning" };
const HAPPY: Shot = { queries: ["happy phone", "smiling laptop", "relaxed home"], show: ["person/man/woman"], picture: "A tidy bright living room with an open laptop on a low wooden table" };
const SHELF: Shot = { queries: ["shopping shelves", "supermarket aisle", "store shopping"], show: ["shelf/shelves/aisle/store"], picture: "Long store shelves full of plain boxes seen from the middle of an empty aisle" };
const CART: Shot = { queries: ["pushing shopping cart", "shopping cart", "trolley store"], show: ["cart/trolley"], picture: "An empty metal shopping cart standing in a wide bright store aisle" };
const PARCEL: Shot = { queries: ["opening parcel", "unboxing package", "cardboard box"], show: ["box/parcel/package"], picture: "A plain brown cardboard box standing on a wooden table by a bright window" };
const TABLE: Shot = { queries: ["wooden table", "empty table", "sunlight table"], show: ["table/counter/desk/wood/wooden"], picture: "An empty clean wooden table in soft morning sunlight with a small green plant behind it" };

export const AD_BACKUP_STORIES: readonly Story[] = [
  {
    hook: "고르다 지치는 순간",
    lines: [
      ["막상 사려고 하면 꼭 헤매게 되죠?", "막상 사려면 헤매죠?"],
      ["비슷한 건 많고, 설명은 길고", "비슷비슷, 설명만 길고"],
      ["하나씩 다 읽자니 시간만 가고", "읽다 보면 시간만"],
      ["이럴 땐 고르는 기준부터 정하고", "기준부터 정하고"],
      ["거기 맞는 것만 보면 끝!", "맞는 것만 보면 끝!"],
    ],
    reveal: (n) => `오늘 살펴볼 상품은, ${n}!`,
    feature: ["사기 전에 볼 점은 가이드에 정리했어요.", "볼 점은 가이드에"],
    shots: [PHONE, LAPTOP, CLOCK, NOTE, HAPPY],
  },
  {
    hook: "장바구니만 가득",
    lines: [
      ["장바구니에 담아만 두고 계신가요?", "담아만 두셨나요?"],
      ["이것도 좋아 보이고, 저것도 끌리고", "이것도 저것도 끌리고"],
      ["밤마다 들여다보자니 눈만 아프고", "밤마다 눈만 아프고"],
      ["그럴 땐 나에게 필요한 것부터 적고", "필요한 것부터 적고"],
      ["하나씩 지우면 답이 나와요!", "지우면 답이 보여요"],
    ],
    reveal: (n) => `그래서 소개할게요, ${n}!`,
    feature: ["나에게 맞는지 가이드에서 살펴보세요.", "나에게 맞는지 확인"],
    shots: [SOFA, PHONE, TIRED, NOTE, COFFEE],
  },
  {
    hook: "매장 앞에서 멈칫",
    lines: [
      ["진열대 앞에서 멈칫한 적 있죠?", "진열대 앞에서 멈칫"],
      ["종류는 끝이 없고, 다리는 아프고", "종류는 끝이 없고"],
      ["아무거나 집자니 후회할까 걱정되고", "아무거나 집자니 걱정"],
      ["미리 볼 점만 알아 두고 가면", "볼 점만 알고 가면"],
      ["망설이지 않고 바로 고르죠!", "망설임 없이 바로!"],
    ],
    reveal: (n) => `미리 알아볼 상품, ${n}!`,
    feature: ["장점과 아쉬운 점을 함께 적어 두었어요.", "장점도 아쉬운 점도"],
    shots: [SHELF, CART, SHELF, PHONE, CART],
  },
  {
    hook: "사고 나서 아차",
    lines: [
      ["택배 열고 아차 싶었던 적 있으세요?", "택배 열고 아차"],
      ["생각한 것과 다르고, 자리만 차지하고", "생각과 다르고"],
      ["되돌려 보내자니 그것도 일이고", "돌려보내기도 일"],
      ["다음엔 사기 전에 딱 확인하고", "사기 전에 확인하고"],
      ["마음 편하게 받아 보세요!", "마음 편하게!"],
    ],
    reveal: (n) => `함께 확인해 볼 상품, ${n}!`,
    feature: ["확인할 점을 글 하나에 모았어요.", "확인할 점 모음"],
    shots: [PARCEL, PARCEL, TIRED, LAPTOP, COFFEE],
  },
  {
    hook: "검색만 하다 하루 끝",
    lines: [
      ["검색만 하다가 하루가 갔나요?", "검색만 하다 하루"],
      ["창은 자꾸 늘고, 머리는 복잡해지고", "머리는 복잡해지고"],
      ["그냥 덮자니 내일 또 찾아야 하고", "내일 또 찾아야 하고"],
      ["잠깐 멈추고 쓸 곳부터 떠올리면", "쓸 곳부터 떠올리면"],
      ["남는 건 얼마 안 되거든요!", "남는 건 얼마 안 돼요"],
    ],
    reveal: (n) => `그중에서 볼 상품은, ${n}!`,
    feature: ["누구에게 어울리는지 가이드에 담았어요.", "누구에게 어울릴까"],
    shots: [LAPTOP, TIRED, LAPTOP, COFFEE, HAPPY],
  },
  {
    hook: "선택이 제일 어려워",
    lines: [
      ["필요하긴 한데 뭘 사야 할지 막막하죠?", "뭘 사야 할지 막막"],
      ["주변에 물어도 말이 다 다르고", "물어도 다 다르고"],
      ["미루고 미루자니 계속 신경 쓰이고", "미루자니 신경 쓰이고"],
      ["오늘은 비교표부터 한번 펼쳐 보고", "비교표부터 펼치고"],
      ["고민을 여기서 끝내요!", "고민은 여기서 끝!"],
    ],
    reveal: (n) => `비교표 속 상품, ${n}!`,
    feature: ["다른 점이 한눈에 보이게 정리했어요.", "다른 점이 한눈에"],
    shots: [PHONE, COFFEE, CLOCK, LAPTOP, HAPPY],
  },
  {
    hook: "미루다 또 빈손",
    lines: [
      ["주말에 사야지 하고 또 지나갔죠?", "또 지나간 주말"],
      ["생각날 땐 바쁘고, 한가할 땐 잊어버리고", "바쁘면 또 잊고"],
      ["급하게 사자니 꼼꼼히 못 보고", "급하면 꼼꼼히 못 보고"],
      ["살 때 볼 것만 짧게 챙겨 두고", "볼 것만 챙겨 두고"],
      ["생각난 김에 바로 정해요!", "생각난 김에 바로!"],
    ],
    reveal: (n) => `생각난 김에 볼 상품, ${n}!`,
    feature: ["짧게 읽고 정할 수 있게 정리했어요.", "짧게 읽고 결정"],
    shots: [PHONE, CLOCK, SOFA, NOTE, HAPPY],
  },
  {
    hook: "이름만 봐선 몰라요",
    lines: [
      ["상품 이름만 보고 어떤 건지 아시겠어요?", "이름만 보고 알까요?"],
      ["낯선 말이 가득하고, 글씨는 작고", "낯선 말만 가득"],
      ["뜻을 찾아 가며 읽자니 머리가 아프고", "뜻 찾다 머리 아프고"],
      ["쉬운 말로 풀어 놓은 걸 보면서", "쉬운 말로 풀어 보면"],
      ["무엇이 다른지 금방 보여요!", "차이가 금방 보여요"],
    ],
    reveal: (n) => `쉽게 풀어 볼 상품, ${n}!`,
    feature: ["어려운 말은 가이드에서 쉽게 풀었어요.", "어려운 말도 쉽게"],
    shots: [LAPTOP, SHELF, TIRED, NOTE, COFFEE],
  },
  {
    hook: "선물 고르다 진땀",
    lines: [
      ["누구 줄 건데 더 고민되지 않나요?", "남 줄 거라 더 고민"],
      ["취향은 모르겠고, 날짜는 다가오고", "날짜는 다가오고"],
      ["무난하게 가자니 어딘가 아쉽고", "무난하면 아쉽고"],
      ["받을 사람이 쓸 모습을 그려 보고", "쓸 모습을 그려 보고"],
      ["어울리는 쪽으로 마음을 정해요!", "어울리는 쪽으로!"],
    ],
    reveal: (n) => `후보로 올릴 상품, ${n}!`,
    feature: ["어떤 분께 맞는지 따로 적어 두었어요.", "어떤 분께 맞을까"],
    shots: [SHELF, TIRED, PHONE, NOTE, PARCEL],
  },
  {
    hook: "집에 와서 후회",
    lines: [
      ["분위기에 휩쓸려 집어 온 적 있죠?", "분위기에 덥석"],
      ["들고 올 땐 신나고, 풀어 보니 시큰둥", "풀어 보니 시큰둥"],
      ["놔두자니 볼 때마다 속이 쓰리고", "볼 때마다 속 쓰리고"],
      ["다음부턴 집을 나서기 전에 보고", "나서기 전에 보고"],
      ["꼭 쓸 것만 데려와요!", "꼭 쓸 것만!"],
    ],
    reveal: (n) => `먼저 살펴볼 상품, ${n}!`,
    feature: ["쓰기 좋은 상황을 가이드에 담았어요.", "쓰기 좋은 상황은?"],
    shots: [CART, PARCEL, SOFA, LAPTOP, HAPPY],
  },
  {
    hook: "다들 뭐 쓰는 거지",
    lines: [
      ["다른 사람들은 뭘 고르는지 궁금하죠?", "다들 뭘 고를까?"],
      ["추천은 쏟아지고, 광고인지 헷갈리고", "추천은 쏟아지고"],
      ["그대로 따라 사자니 우리 집과 안 맞고", "따라 사자니 안 맞고"],
      ["우리 집 사정에 하나씩 대어 보고", "우리 집에 대어 보고"],
      ["내 기준으로 결정해요!", "내 기준으로 결정!"],
    ],
    reveal: (n) => `기준에 대어 볼 상품, ${n}!`,
    feature: ["고르는 기준과 이유를 같이 적었어요.", "기준과 이유까지"],
    shots: [COFFEE, PHONE, LAPTOP, NOTE, COFFEE],
  },
  {
    hook: "자꾸 미루는 숙제",
    lines: [
      ["사야 할 목록에 몇 주째 그대로인가요?", "목록에 그대로인가요?"],
      ["볼 때마다 찜찜하고, 막상 켜면 귀찮고", "켜면 또 귀찮고"],
      ["처음부터 알아보자니 엄두가 안 나고", "엄두가 안 나고"],
      ["누가 정리해 둔 걸 슬쩍 펼쳐서", "정리된 걸 펼쳐서"],
      ["숙제 하나 시원하게 지워요!", "숙제 하나 끝!"],
    ],
    reveal: (n) => `목록에서 지울 상품, ${n}!`,
    feature: ["처음 보는 분도 따라오기 쉽게 썼어요.", "처음이어도 쉽게"],
    shots: [CLOCK, SOFA, CLOCK, PHONE, HAPPY],
  },
];

/** When even the name cannot be said (a price or a forbidden word in it). */
const NO_NAME = "오늘의 상품";

/**
 * The ready-made script least like the recent ones. Never fails for a product of the guide: a name that
 * breaks a rule is shortened word by word, and in the end left out.
 */
export function backupAdScript({ input, productId, name, recent = [] }: { input: VideoScriptInput; productId: number; name: string; recent?: string[] }): { script: VideoScript; model: string } {
  const product = input.products.find((p) => p.productId === productId);
  if (!product) throw new VideoScriptError("광고에 쓸 상품이 이 글에 없습니다.");
  const only = { ...input, products: [product] };
  const words = name.split(" ");
  const names = [name, ...words.map((_, i) => words.slice(0, words.length - 1 - i).join(" ")), NO_NAME].filter((n) => n.trim().length > 1);
  const spokenOf = (s: Story) => s.lines.map(([n]) => n).join(" ");
  const closeness = (s: Story) => Math.max(0, ...recent.map((r) => similarity(spokenOf(s), r)));
  const stories = [...AD_BACKUP_STORIES].sort((a, b) => closeness(a) - closeness(b));
  let issues: string[] = [];
  for (const shown of names) {
    for (const story of stories) {
      const said = sayableName(shown);
      const lines: Line[] = [...story.lines, [story.reveal(said), shown], story.feature];
      try {
        const script = validateVideoScript(
          {
            hook: story.hook,
            scenes: AD_SCENES.map(({ kind }, i) => ({ kind, narration: lines[i]![0], caption: lines[i]![1], ...(kind === "product" ? { productId } : {}) })),
            ad: { shots: AD_SHOT_STEPS.map((_, i) => story.shots[i] ?? TABLE) },
          },
          only,
        );
        // The guide's product names are not checked against the searches: these are fixed, plain words.
        issues = adScriptIssues(script, { productNames: [], spokenNames: { [productId]: said }, facts: [product.name, input.post.title] });
        if (issues.length === 0) return { script, model: AD_BACKUP_MODEL };
      } catch (e) {
        if (!(e instanceof VideoScriptError)) throw e;
        issues = e.issues;
      }
    }
  }
  throw new VideoScriptError(issues);
}
