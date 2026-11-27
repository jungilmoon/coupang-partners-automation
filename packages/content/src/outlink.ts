// /go/[linkId]: resolve a stored Coupang deeplink and record the click. The click row has no
// personal data (no IP, no user agent); the referrer keeps only origin + path.
import { schema } from "@repo/db";
import { and, eq } from "drizzle-orm";
import type { ContentDb } from "./db";

const EXACT_HOSTS = new Set(["link.coupang.com", "coupa.ng", "coupang.com"]);
const MOCK_HOST = "mock-deeplink.invalid";

/** Only https Coupang hosts (and the fake mock host in mock mode): /go can never become an open redirect. */
export function isAllowedOutlink(url: string, { mock }: { mock: boolean }): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (EXACT_HOSTS.has(host) || host.endsWith(".coupang.com")) return true;
  return mock && host === MOCK_HOST;
}

export function sanitizeReferrer(ref: string | null | undefined): string | null {
  if (!ref || !ref.trim()) return null;
  let u: URL;
  try {
    u = new URL(ref.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  return `${u.origin}${u.pathname}`.slice(0, 500);
}

const BOT_RE = /bot\b|bot\/|crawler|crawl|spider|slurp|yeti|daum|facebookexternalhit|bingpreview|headlesschrome|lighthouse/i;

/** Used only to skip crawler hits; the user agent is never stored. */
export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return false;
  return BOT_RE.test(ua);
}

export async function resolveOutlink(
  db: ContentDb,
  linkId: number,
  { mock }: { mock: boolean },
): Promise<{ linkId: number; url: string } | null> {
  const [link] = await db
    .select({ id: schema.links.id, url: schema.links.deeplinkUrl })
    .from(schema.links)
    .where(eq(schema.links.id, linkId));
  if (!link || !isAllowedOutlink(link.url, { mock })) return null;
  return { linkId: link.id, url: link.url };
}

export async function recordClick(
  db: ContentDb,
  { linkId, postId, referrer, now }: { linkId: number; postId: number | null; referrer: string | null; now?: Date },
): Promise<void> {
  let storedPostId: number | null = null;
  if (postId !== null) {
    // Attribute the click to a post only if that published post really shows this link.
    const [row] = await db
      .select({ id: schema.posts.id })
      .from(schema.posts)
      .innerJoin(schema.postProducts, eq(schema.postProducts.postId, schema.posts.id))
      .where(and(eq(schema.posts.id, postId), eq(schema.posts.status, "published"), eq(schema.postProducts.linkId, linkId)));
    storedPostId = row ? row.id : null;
  }
  await db.insert(schema.clicks).values({
    linkId,
    postId: storedPostId,
    referrer: sanitizeReferrer(referrer),
    ...(now ? { clickedAt: now } : {}),
  });
}
