import { describe, expect, it } from "vitest";
import * as contentIndex from "./index";
import type { PublicPost } from "./public-site";
import { buildGuideJsonLd, buildRss, serializeJsonLd } from "./seo";

const PAGE_URL = "https://example.com/guide/air-fryer-guide";
const SITE_NAME = "캐시픽";

function makePost(overrides: Partial<PublicPost> = {}): PublicPost {
  return {
    id: 1,
    slug: "air-fryer-guide",
    type: "guide",
    // The title and FAQ mention a number on purpose: JSON-LD prices must come from products only.
    title: "에어프라이어 고르는 법 9,900원부터",
    summary: "바스켓 크기와 세척 편의를 기준으로 정리했습니다.",
    criteria: [{ name: "바스켓 크기", description: "식구 수를 떠올려 보세요." }],
    faq: [
      { q: "종이 호일을 써도 되나요?", a: "설명서에서 허용 여부를 확인하세요." },
      { q: "가장 싼 건 얼마인가요?", a: "글에는 1,000원이라고 적혀 있어도 가격은 상품 카드를 보세요." },
    ],
    publishedAt: new Date("2026-11-25T01:00:00Z"),
    updatedAt: new Date("2026-11-26T01:00:00Z"),
    priceBasisDate: "2026-11-25",
    category: { slug: "kitchen", name: "주방" },
    products: [
      {
        productId: 101,
        name: "에어프라이어 5L",
        price: 39900,
        imageUrl: "https://image.coupangcdn.com/fryer.jpg",
        isRocket: true,
        isAvailable: true,
        linkId: 201,
        pros: ["바스켓이 분리됩니다."],
        cons: ["소리가 큰 편입니다."],
        bestFor: "맞벌이 가정",
      },
      {
        productId: 102,
        name: "전기포트 1.7L",
        price: 31900,
        imageUrl: null,
        isRocket: false,
        isAvailable: false,
        linkId: 202,
        pros: ["물이 빨리 끓습니다."],
        cons: ["물때를 자주 닦아야 합니다."],
        bestFor: "차를 즐기는 분",
      },
    ],
    comparison: {
      columns: ["쓰임새"],
      rows: [
        { productId: 101, name: "에어프라이어 5L", cells: ["굽기"] },
        { productId: 102, name: "전기포트 1.7L", cells: ["물 끓이기"] },
      ],
    },
    ...overrides,
  };
}

type Json = Record<string, unknown>;

describe("seo", () => {
  it("is exported from the package index", () => {
    expect(contentIndex.serializeJsonLd).toBe(serializeJsonLd);
    expect(contentIndex.buildGuideJsonLd).toBe(buildGuideJsonLd);
    expect(contentIndex.buildRss).toBe(buildRss);
  });

  describe("serializeJsonLd", () => {
    it("escapes every < so a </script> string cannot close the script tag", () => {
      const data = { name: "</script><script>alert(1)</script>", nested: ["<b>", { x: "a<b" }] };
      const out = serializeJsonLd(data);
      expect(out).not.toContain("<");
      expect(out).not.toContain("</script>");
      expect(out).toContain("\\u003c");
      expect(JSON.parse(out)).toEqual(data);
    });

    it("produces plain JSON for safe input", () => {
      const data = { "@context": "https://schema.org", "@type": "Thing", name: "에어프라이어" };
      expect(JSON.parse(serializeJsonLd(data))).toEqual(data);
    });
  });

  describe("buildGuideJsonLd", () => {
    it("returns an ItemList followed by a FAQPage", () => {
      const out = buildGuideJsonLd(makePost(), { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      expect(out).toHaveLength(2);
      expect(out[0]!["@type"]).toBe("ItemList");
      expect(out[1]!["@type"]).toBe("FAQPage");
      for (const o of out) expect(o["@context"]).toBe("https://schema.org");
    });

    it("lists every product with its DB price, KRW, availability and the page URL", () => {
      const post = makePost();
      const [itemList] = buildGuideJsonLd(post, { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      const elements = itemList!.itemListElement as Json[];
      expect(elements).toHaveLength(2);

      expect(elements[0]).toMatchObject({
        "@type": "ListItem",
        position: 1,
        item: {
          "@type": "Product",
          name: "에어프라이어 5L",
          image: "https://image.coupangcdn.com/fryer.jpg",
          offers: {
            "@type": "Offer",
            price: 39900,
            priceCurrency: "KRW",
            availability: "https://schema.org/InStock",
            url: PAGE_URL,
          },
        },
      });
      expect(elements[1]).toMatchObject({
        "@type": "ListItem",
        position: 2,
        item: {
          "@type": "Product",
          name: "전기포트 1.7L",
          offers: {
            "@type": "Offer",
            price: 31900,
            priceCurrency: "KRW",
            availability: "https://schema.org/OutOfStock",
            url: PAGE_URL,
          },
        },
      });
    });

    it("omits image when the product has no imageUrl", () => {
      const [itemList] = buildGuideJsonLd(makePost(), { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      const second = (itemList!.itemListElement as Json[])[1]!.item as Json;
      expect("image" in second).toBe(false);
    });

    it("never links offers to Coupang or a deeplink", () => {
      const out = serializeJsonLd(buildGuideJsonLd(makePost(), { pageUrl: PAGE_URL, siteName: SITE_NAME }));
      expect(out).not.toMatch(/coupang\.com|coupa\.ng|mock-deeplink/);
      expect(out).not.toContain("/go/");
    });

    it("uses only product prices, never numbers from the text", () => {
      const out = buildGuideJsonLd(makePost(), { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      const prices = ((out[0]!.itemListElement as Json[]).map((e) => ((e.item as Json).offers as Json).price));
      expect(prices).toEqual([39900, 31900]);
      expect(prices).not.toContain(9900);
      expect(prices).not.toContain(1000);
    });

    it("reflects a changed DB price", () => {
      const post = makePost();
      post.products[0] = { ...post.products[0]!, price: 35000 };
      const [itemList] = buildGuideJsonLd(post, { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      expect((((itemList!.itemListElement as Json[])[0]!.item as Json).offers as Json).price).toBe(35000);
    });

    it("builds FAQPage questions from the faq", () => {
      const [, faq] = buildGuideJsonLd(makePost(), { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      expect(faq!.mainEntity).toEqual([
        {
          "@type": "Question",
          name: "종이 호일을 써도 되나요?",
          acceptedAnswer: { "@type": "Answer", text: "설명서에서 허용 여부를 확인하세요." },
        },
        {
          "@type": "Question",
          name: "가장 싼 건 얼마인가요?",
          acceptedAnswer: { "@type": "Answer", text: "글에는 1,000원이라고 적혀 있어도 가격은 상품 카드를 보세요." },
        },
      ]);
    });

    it("omits FAQPage when there is no faq", () => {
      const out = buildGuideJsonLd(makePost({ faq: [] }), { pageUrl: PAGE_URL, siteName: SITE_NAME }) as Json[];
      expect(out).toHaveLength(1);
      expect(out[0]!["@type"]).toBe("ItemList");
    });
  });

  describe("buildRss", () => {
    const items = [
      {
        title: "에어프라이어 고르는 법",
        path: "/guide/air-fryer-guide",
        summary: "바스켓 크기를 기준으로 정리했습니다.",
        publishedAt: new Date("2026-11-25T01:00:00Z"),
      },
      {
        title: "A & B <C> \"D\" 'E'",
        path: "/guide/a-b",
        summary: "x < y & z > w",
        publishedAt: new Date("2026-11-26T01:00:00Z"),
      },
    ];
    const rss = buildRss({ siteUrl: "https://example.com", title: "캐시픽 & 친구들", description: "구매 가이드", items });

    it("is an RSS 2.0 document with channel title, link and description", () => {
      expect(rss).toContain('<rss version="2.0"');
      expect(rss).toContain("<channel>");
      expect(rss).toContain("<title>캐시픽 &amp; 친구들</title>");
      expect(rss).toContain("<link>https://example.com</link>");
      expect(rss).toContain("<description>구매 가이드</description>");
    });

    it("renders one item per entry with absolute link, guid, description and RFC-822 pubDate", () => {
      expect(rss.match(/<item>/g)).toHaveLength(2);
      expect(rss).toContain("<title>에어프라이어 고르는 법</title>");
      expect(rss).toContain("<link>https://example.com/guide/air-fryer-guide</link>");
      expect(rss).toMatch(/<guid[^>]*>https:\/\/example\.com\/guide\/air-fryer-guide<\/guid>/);
      expect(rss).toContain("<description>바스켓 크기를 기준으로 정리했습니다.</description>");
      expect(rss).toContain(`<pubDate>${new Date("2026-11-25T01:00:00Z").toUTCString()}</pubDate>`);
    });

    it("escapes & < > \" ' in text", () => {
      expect(rss).toMatch(/<title>A &amp; B &lt;C&gt; (&quot;|&#34;)D(&quot;|&#34;) (&apos;|&#39;)E(&apos;|&#39;)<\/title>/);
      expect(rss).toContain("<description>x &lt; y &amp; z &gt; w</description>");
      expect(rss).not.toContain("<C>");
    });
  });
});
