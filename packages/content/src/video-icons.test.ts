// Step 11-3: every scene gets a graphic picked from its own words (no product photos yet).
import { describe, expect, it } from "vitest";
import { SCENE_ICONS, pickSceneIcon } from "./video-icons";

describe("pickSceneIcon", () => {
  it.each([
    ["compare", "두께와 질감", "layers"],
    ["compare", "포장 방식", "package"],
    ["compare", "배송 방식", "truck"],
    ["compare", "수량과 사용 빈도", "boxes"],
    ["compare", "물통 용량", "gauge"],
    ["compare", "세척 편의성", "sparkles"],
    ["compare", "소음과 부가 기능", "volume"],
    ["compare", "사용 공간", "home"],
    ["compare", "색상 구성", "palette"],
    ["product", "브릭글로 위생장갑", "hand"],
    ["product", "MIFAN 가습기", "droplets"],
    ["product", "세타필 로션", "droplets"],
    ["product", "펜몽 습자지", "palette"],
    ["product", "알 수 없는 물건", "shopping-bag"],
    ["intro", "손이 편한 위생장갑", "search"],
    ["summary", "두께·포장 확인", "list-checks"],
  ] as const)("%s %s → %s", (kind, text, icon) => {
    expect(pickSceneIcon(kind, text, "손이 편한 위생장갑 가습기 로션 습자지")).toBe(icon);
  });

  it("tells same-kind products apart by their feature, so a gloves video is not five hands", () => {
    const topic = "손이 편한 위생장갑 고르는 법과 상품 5종 비교";
    const icons = [
      ["코멧 위생장갑", "먼저 코멧 위생장갑은 착용감을 우선하는 분께 잘 맞아요."],
      ["브릭글로 도톰형", "튼튼한 느낌을 중시하는 분이라면 브릭글로 도톰형이 좋아요."],
      ["EZn이지엔 플러스", "EZn이지엔 플러스는 대용량을 쟁여 두고 꾸준히 쓰는 분께 어울려요."],
      ["EZn이지엔 라이트", "간단한 조리나 정리용으로 넉넉히 쓰고 싶은 분께는 EZn이지엔 라이트를 권해요."],
      ["레디홈 케이스형", "마지막으로 레디홈 케이스형은 여러 곳에 두고 빠르게 뽑아 쓰고 싶은 분께 추천해요."],
    ].map(([caption, narration]) => pickSceneIcon("product", caption!, topic, narration));
    expect(icons).toEqual(["hand", "layers", "boxes", "hand", "package"]);
  });

  it("uses the post topic for product scenes whose name says nothing (위생장갑 post → hand)", () => {
    expect(pickSceneIcon("product", "코멧", "손이 편한 위생장갑 고르는 법")).toBe("hand");
  });

  it("only returns icons from the fixed list", () => {
    for (const kind of ["intro", "product", "compare", "summary"] as const) {
      expect(SCENE_ICONS).toContain(pickSceneIcon(kind, "아무 말", "아무 제목"));
    }
  });
});
