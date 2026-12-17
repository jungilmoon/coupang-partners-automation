import "server-only";
// Cached reads for the reader site. Readers only ever hit the DB (never Coupang), and these caches
// are shared by every visitor. Admin status changes call updateTag(PUBLIC_TAG).
import {
  getCategoryPage,
  getPublicVideo,
  getPublishedPost,
  listCategories,
  listForSitemap,
  listDeals,
  listPublicVideos,
  listPublishedPosts,
  type PublicPost,
} from "@repo/content";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "./db";

import { PUBLIC_TAG } from "./cache-tags";

export { PUBLIC_TAG };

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

export async function cachedDeals(date: string) {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return listDeals(getDb(), date);
}

/** Step 11: /v/[code] landing (a published guide's video). */
export async function cachedVideo(code: string) {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return getPublicVideo(getDb(), code);
}

export async function cachedVideoList() {
  "use cache";
  cacheTag(PUBLIC_TAG);
  cacheLife("hours");
  return listPublicVideos(getDb(), { limit: 50 });
}
