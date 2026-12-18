// No imports: used by videos.ts, video-render.ts, the worker and the render CI without import cycles.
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

const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/**
 * Downloads a Coupang API product image (step 11-3d) for one render or one QA check; callers keep
 * it in memory or a temp folder only. Only Coupang hosts on every redirect hop (at most 3),
 * image/* up to 8MB. null when it cannot be used (the scene falls back to its icon).
 */
export async function fetchCoupangImage(url: string, fetch: (input: string, init?: RequestInit) => Promise<Response>): Promise<Buffer | null> {
  try {
    // Redirects are followed by hand so every hop must be a Coupang image host.
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isCoupangImageUrl(current)) return null;
      const res = await fetch(current, { redirect: "manual" });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        if (!next) return null;
        current = new URL(next, current).toString();
        continue;
      }
      if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
      if (Number(res.headers.get("content-length") ?? "0") > MAX_PRODUCT_IMAGE_BYTES) return null;
      const body = Buffer.from(await res.arrayBuffer());
      return body.length > 0 && body.length <= MAX_PRODUCT_IMAGE_BYTES ? body : null;
    }
    return null;
  } catch {
    return null;
  }
}
