// Worker -> web: drop the public-site cache after the worker publishes or changes posts.
// Protected by a shared secret (REVALIDATE_SECRET) in the x-revalidate-secret header.
import { revalidateTag } from "next/cache";
import { timingSafeEqual } from "node:crypto";
import { PUBLIC_TAG } from "../../../lib/cache-tags";

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(request: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) return Response.json({ error: "revalidation is not configured" }, { status: 503 });
  const given = request.headers.get("x-revalidate-secret") ?? "";
  if (!sameSecret(given, secret)) return Response.json({ error: "unauthorized" }, { status: 401 });
  revalidateTag(PUBLIC_TAG, { expire: 0 });
  return Response.json({ revalidated: true });
}
