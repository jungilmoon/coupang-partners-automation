// CSV download of the performance report (admins only). BOM + CRLF so Excel opens Korean text.
import { defaultRange, reportByCategory, reportByPost, toCsv } from "@repo/content";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

const isDate = (v: string | null): v is string => v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function GET(request: NextRequest) {
  await requireAdmin();
  const sp = request.nextUrl.searchParams;
  const fallback = defaultRange(new Date(), 14);
  const from = isDate(sp.get("from")) ? sp.get("from")! : fallback.from;
  const to = isDate(sp.get("to")) ? sp.get("to")! : fallback.to;
  const range = from <= to ? { from, to } : { from: to, to: from };
  const groupBy = sp.get("groupBy") === "category" ? "category" : "post";
  const db = getDb();

  let csv: string;
  if (groupBy === "category") {
    const rows = await reportByCategory(db, range);
    csv = toCsv(rows, [
      { key: "categoryName", label: "카테고리" },
      { key: "clicks", label: "클릭" },
      { key: "orders", label: "주문(추정)" },
      { key: "commission", label: "수수료(원)" },
      { key: "conversionRate", label: "전환율" },
    ]);
  } else {
    const { rows, unattributed } = await reportByPost(db, range);
    csv = toCsv(
      [
        ...rows,
        { title: "글 밖에서 발생", slug: "", categoryName: "", clicks: "", orders: unattributed.orders, commission: unattributed.commission, conversionRate: "" },
      ],
      [
        { key: "title", label: "글" },
        { key: "slug", label: "주소" },
        { key: "categoryName", label: "카테고리" },
        { key: "clicks", label: "클릭" },
        { key: "orders", label: "주문(추정)" },
        { key: "commission", label: "수수료(원)" },
        { key: "conversionRate", label: "전환율" },
      ],
    );
  }
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${groupBy}-${range.from}_${range.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
