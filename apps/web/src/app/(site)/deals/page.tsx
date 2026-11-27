import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "오늘의 특가",
  description: "매일 아침 갱신되는 오늘의 특가",
  alternates: { canonical: "/deals" },
};

// Gold box deals are collected by the worker at 07:40 KST (step 7). Until then there is no data.
export default function DealsPage() {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">오늘의 특가</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        특가 정보는 준비 중입니다. 매일 아침 새로 모은 특가를 이곳에 정리할 예정입니다.
      </p>
    </div>
  );
}
