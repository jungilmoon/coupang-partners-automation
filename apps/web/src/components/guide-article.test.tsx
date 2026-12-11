import { DISCLOSURE_TEXT, type PublicPost } from "@repo/content";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GuideArticle } from "./guide-article";

const BASIS_NOTE = "(2026-11-25 기준, 변동될 수 있음)";

function makePost(): PublicPost {
  return {
    id: 42,
    slug: "air-fryer-guide",
    type: "guide",
    title: "에어프라이어 고르는 법과 추천 3선",
    summary: "바스켓 크기와 세척 편의를 기준으로 주방 소형 가전을 정리했습니다.",
    criteria: [
      { name: "바스켓 크기", description: "식구 수를 떠올려 보세요." },
      { name: "세척 편의", description: "분리 여부를 확인하세요." },
    ],
    faq: [{ q: "종이 호일을 써도 되나요?", a: "설명서에서 허용 여부를 확인하세요." }],
    publishedAt: new Date("2026-11-25T01:00:00Z"),
    updatedAt: new Date("2026-11-26T01:00:00Z"),
    priceBasisDate: "2026-11-25",
    category: { slug: "kitchen", name: "주방" },
    products: [
      {
        productId: 101,
        name: "에어프라이어 5L",
        price: 39900,
        imageUrl: null,
        isRocket: true,
        isAvailable: true,
        linkId: 201,
        pros: ["바스켓이 분리돼 씻기 편합니다."],
        cons: ["작동 소리가 조용한 편은 아닙니다."],
        bestFor: "간편식을 자주 데우는 맞벌이 가정",
      },
      {
        productId: 102,
        name: "전기포트 1.7L",
        price: 31900,
        imageUrl: null,
        isRocket: false,
        isAvailable: false, // sold out
        linkId: 202,
        pros: ["물이 빨리 끓습니다."],
        cons: ["물때를 자주 닦아야 합니다."],
        bestFor: "차를 즐기는 분",
      },
      {
        productId: 103,
        name: "무선 핸드블렌더",
        price: 48800,
        imageUrl: null,
        isRocket: true,
        isAvailable: true,
        linkId: null, // no deeplink yet
        pros: ["무선이라 편합니다."],
        cons: ["충전 시간을 확인해야 합니다."],
        bestFor: "이유식을 만드는 분",
      },
    ],
    comparison: {
      columns: ["쓰임새", "세척"],
      rows: [
        { productId: 101, name: "에어프라이어 5L", cells: ["굽기·데우기", "바스켓 분리"] },
        { productId: 102, name: "전기포트 1.7L", cells: ["물 끓이기", "내부 닦기"] },
        { productId: 103, name: "무선 핸드블렌더", cells: ["갈기·섞기", "날 분리 확인"] },
      ],
    },
  };
}

function render(post: PublicPost = makePost()): string {
  return renderToStaticMarkup(<GuideArticle post={post} />);
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

function anchors(html: string): string[] {
  return html.match(/<a\b[^>]*>/g) ?? [];
}

function hrefOf(tag: string): string | null {
  return tag.match(/\bhref="([^"]*)"/)?.[1] ?? null;
}

describe("GuideArticle", () => {
  it("renders the title in an h1", () => {
    const html = render();
    const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/);
    expect(h1).not.toBeNull();
    expect(stripTags(h1![1]!)).toContain("에어프라이어 고르는 법과 추천 3선");
    expect(html.match(/<h1\b/g)).toHaveLength(1);
  });

  it("puts the disclosure in the element right after the h1, before any other content", () => {
    const html = render();
    const afterH1 = html.slice(html.indexOf("</h1>") + "</h1>".length);

    // The very next element after </h1> holds the disclosure.
    const next = afterH1.match(/^\s*<([a-z][a-z0-9]*)\b[^>]*>/);
    expect(next).not.toBeNull();
    const tag = next![1]!;
    const firstElement = afterH1.slice(0, afterH1.indexOf(`</${tag}>`) + tag.length + 3);
    expect(stripTags(firstElement)).toContain(DISCLOSURE_TEXT);

    // No other text sits between the title and the disclosure.
    expect(stripTags(afterH1).trimStart().startsWith(DISCLOSURE_TEXT)).toBe(true);

    // And it comes before the summary and the first product.
    const text = stripTags(html);
    const disclosureAt = text.indexOf(DISCLOSURE_TEXT);
    expect(disclosureAt).toBeGreaterThan(-1);
    expect(disclosureAt).toBeLessThan(text.indexOf(makePost().summary));
    expect(disclosureAt).toBeLessThan(text.indexOf("에어프라이어 5L"));
  });

  it("links an available product to /go/{linkId}?p={postId} with sponsored nofollow in a new tab", () => {
    const html = render();
    const goLinks = anchors(html).filter((a) => hrefOf(a)?.startsWith("/go/"));
    expect(goLinks.length).toBeGreaterThan(0);
    for (const a of goLinks) {
      expect(hrefOf(a)).toBe("/go/201?p=42");
      expect(a).toMatch(/\brel="sponsored nofollow"/);
      expect(a).toMatch(/\btarget="_blank"/);
    }
  });

  it("makes the product image a /go link too (same sponsored nofollow new-tab rules) and shows it large", () => {
    const post = makePost();
    post.products = post.products.map((p) => ({ ...p, imageUrl: `https://ads-partners.coupang.com/image1/${p.productId}` }));
    const html = render(post);
    const imgTag = (id: number) => html.match(new RegExp(`<img [^>]*src="https://ads-partners.coupang.com/image1/${id}"[^>]*>`))![0];
    /** The <a> tag still open where the image starts, or null. */
    const openAnchorBefore = (tag: string) => {
      const before = html.slice(0, html.indexOf(tag));
      const open = before.lastIndexOf("<a ");
      return open > before.lastIndexOf("</a>") ? before.slice(open, before.indexOf(">", open) + 1) : null;
    };

    const a = openAnchorBefore(imgTag(101));
    expect(a, "image of the available product is wrapped in a link").not.toBeNull();
    expect(hrefOf(a!)).toBe("/go/201?p=42");
    expect(a).toMatch(/ rel="sponsored nofollow"/);
    expect(a).toMatch(/ target="_blank"/);
    expect(imgTag(101)).toMatch(/ width="320"/);

    // Sold out (102) and no link (103): plain image, never a /go link.
    for (const id of [102, 103]) expect(openAnchorBefore(imgTag(id)), `image ${id} is not inside a link`).toBeNull();
  });

  it("shows each available product's price with the basis date note next to it", () => {
    const html = render();
    for (const price of ["39,900원", "48,800원"]) {
      const at = html.indexOf(price);
      expect(at, `${price} is rendered`).toBeGreaterThan(-1);
      const noteAt = html.indexOf(BASIS_NOTE, at);
      expect(noteAt, `basis note after ${price}`).toBeGreaterThan(-1);
      const between = html.slice(at + price.length, noteAt);
      // Same line: no block boundary between the price and its note.
      expect(between).not.toMatch(/<\/(p|div|li|section|article|tr|td|th|dd|dt|ul|ol|table|header|footer)>/);
      expect(between.length).toBeLessThan(200);
    }
  });

  it("marks a sold-out product as 품절 and gives it no /go link", () => {
    const html = render();
    expect(html).toContain("품절");
    expect(html).not.toContain("/go/202");
  });

  it("gives a product without a link no /go link", () => {
    const html = render();
    const goHrefs = anchors(html)
      .map(hrefOf)
      .filter((h): h is string => !!h && h.startsWith("/go/"));
    expect(new Set(goHrefs)).toEqual(new Set(["/go/201?p=42"]));
    expect(html).not.toContain("/go/null");
    expect(html).not.toContain("/go/undefined");
  });

  it("renders no script, meta refresh, iframe or inline handlers", () => {
    const html = render();
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/http-equiv="?refresh/i);
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it("never links directly to Coupang or a deeplink host", () => {
    const html = render();
    for (const a of anchors(html)) {
      const href = hrefOf(a) ?? "";
      expect(href).not.toMatch(/coupang\.com|coupa\.ng|mock-deeplink\.invalid/);
    }
    expect(html).not.toMatch(/coupang\.com|coupa\.ng|mock-deeplink\.invalid/);
  });

  it("uses the DB price passed in, not a number from the text", () => {
    const post = makePost();
    post.products[0] = { ...post.products[0]!, price: 35000 };
    const html = render(post);
    expect(html).toContain("35,000원");
    expect(html).not.toContain("39,900원");
  });
});
