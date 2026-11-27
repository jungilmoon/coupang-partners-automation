// Supabase is used for Auth only. The publishable key is safe in the browser.
export function supabaseEnv(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set in .env.local");
  }
  // Only the origin is valid: a URL copied from the Data API page ends in /rest/v1/, which makes
  // every Auth call 404.
  return { url: new URL(url).origin, key };
}
