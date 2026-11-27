import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "지난 특가", robots: { index: false, follow: true } };

export function generateStaticParams() {
  return [{ date: "2026-11-27" }];
}

// Daily archive of gold box deals. The data arrives with the worker (step 7).
export default async function DealsArchivePage({ params }: PageProps<"/deals/[date]">) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">{date} 특가</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">이 날짜의 특가 정보가 없습니다.</p>
    </div>
  );
}
