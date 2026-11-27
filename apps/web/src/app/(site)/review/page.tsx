import type { Metadata } from "next";
import { PostList } from "@/components/post-list";
import { cachedPostList } from "@/lib/public-data";

export const metadata: Metadata = {
  title: "리뷰",
  description: "직접 써 본 상품만 다루는 단일 상품 리뷰",
  alternates: { canonical: "/review" },
};

export default async function ReviewIndex() {
  const posts = await cachedPostList({ type: "review" });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">리뷰</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">직접 써 본 상품만 리뷰합니다.</p>
      <PostList posts={posts} empty="아직 발행된 리뷰가 없습니다." />
    </div>
  );
}
