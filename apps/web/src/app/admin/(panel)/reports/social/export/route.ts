// Step 14: CSV of the short-form funnel (admins only). BOM + CRLF so Excel opens Korean text.
import { defaultRange, funnelByCategory, toCsv, videoFunnel } from "@repo/content";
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
  const groupBy = sp.get("groupBy") === "category" ? "category" : "video";
  const rows = await videoFunnel(getDb(), range);

  const tail = [
    { key: "visits", label: "/v 방문" },
    { key: "clicks", label: "상품 클릭(/v)" },
    { key: "orders", label: "주문(추정)" },
    { key: "commission", label: "수수료(원)" },
  ];
  const csv =
    groupBy === "category"
      ? toCsv(funnelByCategory(rows), [{ key: "categoryName", label: "카테고리" }, { key: "videos", label: "영상" }, { key: "totalViews", label: "조회수 합계" }, ...tail])
      : toCsv(
          rows.map((r) => ({ ...r, youtube: r.views.youtube ?? "", threads: r.views.threads ?? "", instagram: r.views.instagram ?? "", tiktok: r.views.tiktok ?? "", naverClip: r.views.naver_clip ?? "" })),
          [
            { key: "code", label: "코드" },
            { key: "title", label: "글" },
            { key: "categoryName", label: "카테고리" },
            { key: "youtube", label: "유튜브 조회수" },
            { key: "threads", label: "스레드 조회수" },
            { key: "instagram", label: "인스타 조회수" },
            { key: "tiktok", label: "틱톡 조회수" },
            { key: "naverClip", label: "클립 조회수" },
            ...tail,
          ],
        );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="video-funnel-${groupBy}-${range.from}_${range.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
