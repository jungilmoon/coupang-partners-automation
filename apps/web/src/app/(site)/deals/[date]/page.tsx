import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DealList } from "@/components/deal-list";
import { Disclosure } from "@/components/disclosure";
import { cachedDeals } from "@/lib/public-data";

export const metadata: Metadata = { title: "지난 특가", robots: { index: false, follow: true } };

// Pages published after the build are rendered on demand with their params, so this route is
// allowed to block instead of serving an instant shell (Next 16 instant-navigation validation).
export const instant = false;

export function generateStaticParams() {
  return [{ date: "2026-11-27" }];
}

// Daily archive of gold box deals.
export default async function DealsArchivePage({ params }: PageProps<"/deals/[date]">) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{date} 특가</h1>
      <Disclosure />
      <DealList deals={await cachedDeals(date)} />
    </div>
  );
}
