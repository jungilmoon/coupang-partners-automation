// Share image of a rendered video (step 11-3b): the 1200×630 og.jpg made by GitHub Actions. The R2
// bucket is private, so the site reads it with a short signed URL and serves it under its own
// address (KakaoTalk and SNS previews fetch this).
import { presignR2Url, r2CredentialsFromEnv, videoRenderKeys } from "@repo/content";
import { cachedVideo } from "@/lib/public-data";

export async function GET(_request: Request, ctx: RouteContext<"/v/[code]/og.jpg">) {
  const video = await cachedVideo((await ctx.params).code);
  const r2 = r2CredentialsFromEnv(process.env);
  if (!video?.rendered || !r2) return new Response("Not found", { status: 404 });
  const res = await fetch(presignR2Url(r2, { key: videoRenderKeys(video.code).og, expiresSec: 60 }), { cache: "no-store" });
  if (!res.ok || !res.body) return new Response("Not found", { status: 404 });
  return new Response(res.body, {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=3600, s-maxage=86400",
      "x-robots-tag": "noindex",
    },
  });
}
