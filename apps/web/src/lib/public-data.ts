import "server-only";
// Cached reads for the reader site. Readers only ever hit the DB (never Coupang), and these caches
// are shared by every visitor. Admin status changes call updateTag(PUBLIC_TAG).
import {
  getCategoryPage,
  getPublishedPost,
  listCategories,
  listForSitemap,
  listPublishedPosts,
  type PublicPost,
} from "@repo/content";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "./db";

export const PUBLIC_TAG = "public-site";

export async function cachedPost(slug: string, type: "guide" | "review"): Promise<PublicPost | null> {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return getPublishedPost(getDb(), { slug, type });
}

export async function cachedPostList(opts: { type?: "guide" | "review"; categorySlug?: string; limit?: number }) {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return listPublishedPosts(getDb(), opts);
}

export async function cachedCategories() {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("days");
  return listCategories(getDb());
}

export async function cachedCategoryPage(slug: string) {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("days");
  return getCategoryPage(getDb(), slug);
}

export async function cachedSitemapEntries() {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return listForSitemap(getDb());
}
