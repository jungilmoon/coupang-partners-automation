import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { DealList } from "@/components/deal-list";
import { Disclosure } from "@/components/disclosure";
import { cachedDeals } from "@/lib/public-data";

export const metadata: Metadata = {
  title: "오늘의 특가",
  description: "매일 아침 갱신되는 오늘의 특가",
  alternates: { canonical: "/deals" },
};

const kstToday = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function TodayDeals() {
  // "Today" depends on the request time; the deal list itself is cached per date.
  await connection();
  const date = kstToday();
  return <DealList deals={await cachedDeals(date)} />;
}

// Gold box deals are collected by the worker every day at 07:40 KST.
export default function DealsPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">오늘의 특가</h1>
      <Disclosure />
      <p className="text-sm text-neutral-600 dark:text-neutral-400">매일 아침 7시 40분에 새로 모은 특가입니다.</p>
      <Suspense fallback={<p className="text-sm text-neutral-500">불러오는 중…</p>}>
        <TodayDeals />
      </Suspense>
    </div>
  );
}
