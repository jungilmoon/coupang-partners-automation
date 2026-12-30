// Step 11: landing for a short-form video ("프로필 링크 → 코드"). Shows the disclosure under the
// title, the video's products (DB price with basis date, /go links on click only) and the guide.
// Never redirects: a reader chooses where to go.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Disclosure } from "@/components/disclosure";
import { Price } from "@/components/guide-article";
import { ProductImage, ProductLink } from "@/components/product-link";
import { VideoVisitBeacon } from "@/components/video-visit-beacon";
import { cachedPost, cachedVideo, cachedVideoList } from "@/lib/public-data";

export const instant = false;

export async function generateStaticParams() {
  const videos = await cachedVideoList();
  return videos.length > 0 ? videos.map((v) => ({ code: v.code })) : [{ code: "__none__" }];
}

// Landing pages for social traffic only: they repeat the guide, so keep them out of the index.
const robots = { index: false, follow: true };

export async function generateMetadata({ params }: PageProps<"/v/[code]">): Promise<Metadata> {
  const video = await cachedVideo((await params).code);
  if (!video) return { title: "영상을 찾을 수 없습니다", robots };
  const title = `영상 ${video.code} · ${video.postTitle}`;
  // The share image exists once GitHub Actions has rendered the video (step 11-3b).
  const images = video.rendered ? [{ url: `/v/${video.code}/og.jpg`, width: 1200, height: 630 }] : undefined;
  return { title, robots, openGraph: { title, images }, twitter: images ? { card: "summary_large_image", images } : undefined };
}

export default async function VideoLandingPage({ params }: PageProps<"/v/[code]">) {
  const video = await cachedVideo((await params).code);
  if (!video) notFound();
  const post = await cachedPost(video.postSlug, "guide");
  if (!post) notFound();
  // An ad shows one product of the guide: that one comes first, the rest is the comparison it promises.
  const shown = post.products.filter((p) => video.productIds.includes(p.productId));
  const others = post.products.filter((p) => !shown.includes(p));
  const groups = [
    { id: "products", title: "영상에 나온 상품", products: shown },
    { id: "others", title: shown.length > 0 ? "함께 비교한 상품" : "가이드에서 고른 상품", products: others },
  ].filter((g) => g.products.length > 0);

  return (
    <article className="flex flex-col gap-6">
      <VideoVisitBeacon code={video.code} />
      <header className="flex flex-col gap-3">
        <p className="text-sm text-neutral-500">영상 코드 {video.code}</p>
        <h1 className="text-2xl font-bold leading-snug">{post.title}</h1>
        <Disclosure />
      </header>

      {groups.map((g) => (
        <section key={g.id} aria-labelledby={g.id} className="flex flex-col gap-3">
          <h2 id={g.id} className="text-lg font-semibold">
            {g.title}
          </h2>
          {g.products.map((p) => (
            <div key={p.productId} className="flex gap-3 rounded border border-neutral-200 p-3 dark:border-neutral-800">
              {p.imageUrl && (
                <ProductImage
                  src={p.imageUrl}
                  alt={p.name}
                  size={96}
                  linkId={p.isAvailable ? p.linkId : null}
                  postId={post.id}
                  className="h-24 w-24 rounded bg-white"
                />
              )}
              <div className="flex flex-1 flex-col gap-2">
                <p className="font-medium">
                  {p.name}
                  {p.isRocket && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-normal text-blue-800">로켓배송</span>}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {p.isAvailable ? (
                    <Price price={p.price} basisDate={post.priceBasisDate} />
                  ) : (
                    <span className="rounded bg-red-100 px-2 py-0.5 text-sm text-red-800">품절</span>
                  )}
                  {p.isAvailable && p.linkId !== null && <ProductLink linkId={p.linkId} postId={post.id} />}
                </div>
              </div>
            </div>
          ))}
        </section>
      ))}

      <section className="rounded border border-neutral-200 p-4 dark:border-neutral-800">
        <p className="text-sm text-neutral-600 dark:text-neutral-400">고르는 기준과 장단점은 원본 가이드에 자세히 있습니다.</p>
        <Link href={`/guide/${post.slug}`} className="font-medium underline">
          {post.title} 가이드 읽기
        </Link>
      </section>

      {video.footage.length > 0 && (
        <p className="text-xs text-neutral-500">
          영상 속 자료 화면:{" "}
          <a href="https://coverr.co" target="_blank" rel="noopener" className="underline">
            Videos by Coverr
          </a>
          {video.footage.map((f) => (
            <span key={f.page}>
              {" · "}
              <a href={f.page} target="_blank" rel="noopener" className="underline">
                {f.title}
              </a>
            </span>
          ))}
        </p>
      )}

      <p className="text-sm">
        <Link href="/links" className="underline">
          다른 영상 보기
        </Link>
      </p>
    </article>
  );
}
