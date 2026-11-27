import type { MetadataRoute } from "next";
import { cachedSitemapEntries } from "@/lib/public-data";
import { siteUrl } from "@/lib/site";

const STATIC_PATHS = ["/", "/guide", "/review", "/deals", "/about", "/disclosure", "/privacy", "/contact"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const entries = await cachedSitemapEntries();
  return [
    ...STATIC_PATHS.map((path) => ({ url: `${base}${path === "/" ? "" : path}` })),
    ...entries.map((e) => ({ url: `${base}${e.path}`, lastModified: e.lastModified })),
  ];
}
