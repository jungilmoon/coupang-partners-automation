// No imports: used by videos.ts, video-render.ts and the render CI without import cycles.
/**
 * Step 11-3d: product images in videos come only from the Coupang API's image URLs (Coupang
 * Partners answered in writing that product image cuts may be used for Partners activity).
 */
export function isCoupangImageUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return u.hostname === "ads-partners.coupang.com" || /^[a-z0-9-]+\.coupangcdn\.com$/.test(u.hostname);
}
