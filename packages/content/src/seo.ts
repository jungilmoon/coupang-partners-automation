// Structured data and feeds. Prices in JSON-LD come only from post.products (DB values).
import type { PublicPost } from "./public-site";

/** JSON for a <script type="application/ld+json">, with "<" escaped so text can't close the tag. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function buildGuideJsonLd(post: PublicPost, { pageUrl }: { pageUrl: string; siteName: string }): object[] {
  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: post.title,
    itemListElement: post.products.map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: {
        "@type": "Product",
        name: p.name,
        ...(p.imageUrl ? { image: p.imageUrl } : {}),
        offers: {
          "@type": "Offer",
          price: p.price,
          priceCurrency: "KRW",
          availability: p.isAvailable ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          url: pageUrl,
        },
      },
    })),
  };
  if (post.faq.length === 0) return [itemList];
  const faqPage = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: post.faq.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
  return [itemList, faqPage];
}

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function buildRss({
  siteUrl,
  title,
  description,
  items,
}: {
  siteUrl: string;
  title: string;
  description: string;
  items: { title: string; path: string; summary: string; publishedAt: Date }[];
}): string {
  const entries = items
    .map((it) => {
      const link = xml(`${siteUrl}${it.path}`);
      return [
        "<item>",
        `<title>${xml(it.title)}</title>`,
        `<link>${link}</link>`,
        `<guid isPermaLink="true">${link}</guid>`,
        `<description>${xml(it.summary)}</description>`,
        `<pubDate>${it.publishedAt.toUTCString()}</pubDate>`,
        "</item>",
      ].join("");
    })
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "<channel>",
    `<title>${xml(title)}</title>`,
    `<link>${xml(siteUrl)}</link>`,
    `<description>${xml(description)}</description>`,
    "<language>ko</language>",
    entries,
    "</channel>",
    "</rss>",
  ].join("\n");
}
