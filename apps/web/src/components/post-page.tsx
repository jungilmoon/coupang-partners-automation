// Shared body for /guide/[slug] and /review/[slug]: metadata, JSON-LD and the article.
import { buildGuideJsonLd, serializeJsonLd } from "@repo/content";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuideArticle } from "@/components/guide-article";
import { cachedPost, cachedPostList } from "@/lib/public-data";
import { SITE_NAME, siteUrl } from "@/lib/site";

type PostType = "guide" | "review";

export async function staticParamsFor(type: PostType) {
  const posts = await cachedPostList({ type });
  // With Cache Components at least one entry is required; an unknown slug simply 404s.
  return posts.length > 0 ? posts.map((p) => ({ slug: p.slug })) : [{ slug: "__none__" }];
}

export async function metadataFor(type: PostType, slug: string): Promise<Metadata> {
  const post = await cachedPost(slug, type);
  if (!post) return { title: "글을 찾을 수 없습니다", robots: { index: false, follow: false } };
  const path = `/${type}/${post.slug}`;
  return {
    title: post.title,
    description: post.summary,
    alternates: { canonical: path },
    openGraph: {
      type: "article",
      title: post.title,
      description: post.summary,
      url: path,
      siteName: SITE_NAME,
      publishedTime: post.publishedAt.toISOString(),
      modifiedTime: post.updatedAt.toISOString(),
    },
  };
}

export async function PostPage({ type, slug }: { type: PostType; slug: string }) {
  const post = await cachedPost(slug, type);
  if (!post) notFound();
  const jsonLd = buildGuideJsonLd(post, { pageUrl: `${siteUrl()}/${type}/${post.slug}`, siteName: SITE_NAME });
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <GuideArticle post={post} />
    </>
  );
}
