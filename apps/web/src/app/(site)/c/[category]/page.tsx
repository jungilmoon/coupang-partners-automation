import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Disclosure } from "@/components/disclosure";
import { PostList } from "@/components/post-list";
import { ProductLink } from "@/components/product-link";
import { cachedCategories, cachedCategoryPage } from "@/lib/public-data";

// Pages published after the build are rendered on demand with their params, so this route is
// allowed to block instead of serving an instant shell (Next 16 instant-navigation validation).
export const instant = false;

export async function generateStaticParams() {
  const categories = await cachedCategories();
  return categories.length > 0 ? categories.map((c) => ({ category: c.slug })) : [{ category: "__none__" }];
}

export async function generateMetadata({ params }: PageProps<"/c/[category]">): Promise<Metadata> {
  const page = await cachedCategoryPage((await params).category);
  if (!page) return { title: "카테고리를 찾을 수 없습니다", robots: { index: false } };
  return {
    title: `${page.category.name} 구매 가이드`,
    description: `${page.category.name} 카테고리의 구매 가이드와 상품 모음`,
    alternates: { canonical: `/c/${page.category.slug}` },
    // No published guide yet: keep the page out of search results until one is published.
    ...(page.indexable ? {} : { robots: { index: false, follow: true } }),
  };
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export default async function CategoryPage({ params }: PageProps<"/c/[category]">) {
  const page = await cachedCategoryPage((await params).category);
  if (!page) notFound();
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">{page.category.name}</h1>
        <Disclosure />
      </div>
      <section aria-labelledby="cat-guides">
        <h2 id="cat-guides" className="mb-3 text-lg font-semibold">
          구매 가이드
        </h2>
        <PostList posts={page.posts} empty="이 카테고리에는 아직 발행된 가이드가 없습니다." />
      </section>
      <section aria-labelledby="cat-products">
        <h2 id="cat-products" className="mb-3 text-lg font-semibold">
          상품
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {page.products.map((p) => (
            <li key={p.productId} className="flex flex-col gap-2 rounded border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <p className="font-medium">
                {p.name}
                {p.isRocket && <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800">로켓배송</span>}
              </p>
              <p>
                <span className="font-semibold tabular-nums">{won(p.price)}</span>
                <span className="ml-1 text-xs text-neutral-500">({p.basisDate} 기준, 변동될 수 있음)</span>
              </p>
              {p.linkId !== null && <ProductLink linkId={p.linkId} postId={null} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
