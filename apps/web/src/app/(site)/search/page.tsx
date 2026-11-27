import { searchPublished } from "@repo/content";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Disclosure } from "@/components/disclosure";
import { PostList } from "@/components/post-list";
import { ProductLink } from "@/components/product-link";
import { getDb } from "@/lib/db";

export const metadata: Metadata = {
  title: "검색",
  description: "구매 가이드와 상품 검색",
  // Search result pages are thin and endless: keep them out of the index.
  robots: { index: false, follow: true },
};

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

// DB search only: a visitor's search never calls the Coupang API.
async function Results({ searchParams }: { searchParams: PageProps<"/search">["searchParams"] }) {
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 50) : "";
  if (query.length < 2) return <p className="text-sm text-neutral-500">두 글자 이상 입력하세요.</p>;
  const { posts, products } = await searchPublished(getDb(), query, { limit: 20 });
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="r-posts">
        <h2 id="r-posts" className="mb-2 font-semibold">
          가이드 {posts.length}건
        </h2>
        <PostList posts={posts} empty="일치하는 가이드가 없습니다." />
      </section>
      <section aria-labelledby="r-products">
        <h2 id="r-products" className="mb-2 font-semibold">
          상품 {products.length}건
        </h2>
        <ul className="flex flex-col gap-2 text-sm">
          {products.map((p) => (
            <li key={p.productId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-neutral-200 p-3 dark:border-neutral-800">
              <span>
                {p.name}
                <span className="ml-2 font-semibold tabular-nums">{won(p.price)}</span>
                <span className="ml-1 text-xs text-neutral-500">({p.basisDate} 기준, 변동될 수 있음)</span>
              </span>
              {p.linkId !== null && <ProductLink linkId={p.linkId} postId={null} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

async function SearchBox({ searchParams }: { searchParams: PageProps<"/search">["searchParams"] }) {
  const { q } = await searchParams;
  return (
    <form action="/search" role="search" className="flex gap-2">
      <label htmlFor="q" className="sr-only">
        검색어
      </label>
      <input id="q" name="q" type="search" defaultValue={typeof q === "string" ? q : ""} className="input flex-1" placeholder="예: 에어프라이어" />
      <button type="submit" className="btn-primary">
        검색
      </button>
    </form>
  );
}

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">검색</h1>
      <Disclosure />
      <Suspense fallback={null}>
        <SearchBox searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-neutral-500">검색 중…</p>}>
        <Results searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
