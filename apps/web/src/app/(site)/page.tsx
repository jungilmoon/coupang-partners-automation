import Link from "next/link";
import { PostList } from "@/components/post-list";
import { cachedCategories, cachedPostList } from "@/lib/public-data";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/site";

export default async function Home() {
  const [guides, categories] = await Promise.all([cachedPostList({ type: "guide", limit: 6 }), cachedCategories()]);
  return (
    <div className="flex flex-col gap-8">
      <section>
        <h1 className="text-2xl font-bold">{SITE_NAME}</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{SITE_DESCRIPTION}</p>
      </section>

      <section aria-labelledby="categories">
        <h2 id="categories" className="mb-3 text-lg font-semibold">
          카테고리
        </h2>
        <ul className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <li key={c.slug}>
              <Link href={`/c/${c.slug}`} className="inline-block rounded-full border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-900">
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="guides">
        <h2 id="guides" className="mb-3 text-lg font-semibold">
          인기 구매 가이드
        </h2>
        <PostList posts={guides} empty="아직 발행된 가이드가 없습니다." />
      </section>
    </div>
  );
}
