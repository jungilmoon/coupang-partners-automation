import type { Metadata } from "next";
import { PostList } from "@/components/post-list";
import { cachedPostList } from "@/lib/public-data";

export const metadata: Metadata = {
  title: "구매 가이드",
  description: "고르는 기준과 비교표로 정리한 구매 가이드 목록",
  alternates: { canonical: "/guide" },
};

export default async function GuideIndex() {
  const posts = await cachedPostList({ type: "guide" });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">구매 가이드</h1>
      <PostList posts={posts} empty="아직 발행된 가이드가 없습니다." />
    </div>
  );
}
