import { buildRss } from "@repo/content";
import { cachedPostList } from "@/lib/public-data";
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/lib/site";

export async function GET() {
  const posts = await cachedPostList({ limit: 30 });
  const xml = buildRss({
    siteUrl: siteUrl(),
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    items: posts.map((p) => ({
      title: p.title,
      path: `/${p.type === "review" ? "review" : "guide"}/${p.slug}`,
      summary: p.summary,
      publishedAt: p.publishedAt,
    })),
  });
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
