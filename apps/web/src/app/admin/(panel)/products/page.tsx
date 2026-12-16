import { listCategoryOptions, listProducts, listTopics, searchProducts } from "@repo/content";
import { PRODUCT_SOURCE_LABELS } from "@repo/db";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { setTriedByMeAction } from "../actions";
import { ManualPostForm, ManualProductForm, RecheckPriceForm } from "./manual-forms";

export const metadata = { title: "상품" };

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const kstDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(d) : "-";

const pageHref = (query: string, page: number) => {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/admin/products?${s}` : "/admin/products";
};

export default async function ProductsPage({ searchParams }: PageProps<"/admin/products">) {
  await requireAdmin();
  const sp = await searchParams;
  const query = typeof sp.q === "string" ? sp.q.trim() : "";
  const requestedPage = typeof sp.page === "string" ? Number.parseInt(sp.page, 10) : 1;
  const db = getDb();
  const [{ items: products, total, page, pageCount }, allProducts, categories, topics] = await Promise.all([
    searchProducts(db, { query, page: requestedPage }),
    listProducts(db, {}),
    listCategoryOptions(db),
    listTopics(db, { status: "approved" }),
  ]);
  const categoryOptions = categories.map((c) => ({ id: c.id, name: c.name }));
  const postable = allProducts
    .filter((p) => p.isAvailable && p.lastCheckedAt && p.linkCount > 0)
    .map((p) => ({ id: p.id, name: p.name, categoryName: p.categoryName, price: p.price }));

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">상품 풀</h1>
      <p className="text-sm text-neutral-500">
        API 상품의 가격은 워커가 쿠팡 API에서 받아 온 값입니다. 수동 상품은 쿠팡 상품 페이지를 보고 직접 입력하고, &ldquo;가격 확인&rdquo;으로 기준일을 갱신합니다.
      </p>
      <form action="/admin/products" className="flex flex-wrap items-center gap-2">
        <input
          name="q"
          type="search"
          defaultValue={query}
          maxLength={100}
          className="input max-w-sm"
          placeholder="상품명으로 검색"
          aria-label="상품명 검색"
        />
        <button type="submit" className="btn">
          검색
        </button>
        {query && (
          <Link href="/admin/products" className="text-sm underline">
            검색 지우기
          </Link>
        )}
        <span className="text-sm text-neutral-500 tabular-nums">
          {query ? `"${query}" 검색 결과 ` : "전체 "}
          {total.toLocaleString("ko-KR")}개 · {page}/{pageCount}쪽
        </span>
      </form>
      <table className="table-admin">
        <thead>
          <tr>
            <th>상품</th>
            <th>카테고리</th>
            <th>현재가</th>
            <th>가격 이력 (최근 5회)</th>
            <th>마지막 점검</th>
            <th>상태</th>
            <th>내가 써 봄</th>
          </tr>
        </thead>
        <tbody>
          {products.length === 0 && (
            <tr>
              <td colSpan={7} className="text-neutral-500">
                {query ? "검색 결과가 없습니다." : "아직 상품이 없습니다."}
              </td>
            </tr>
          )}
          {products.map((p) => (
            <tr key={p.id}>
              <td>
                {p.name}
                {p.isRocket && <span className="badge ml-1 bg-blue-100 text-blue-800">로켓</span>}
                {p.source === "manual" && <span className="badge ml-1 bg-amber-100 text-amber-800">{PRODUCT_SOURCE_LABELS.manual}</span>}
                {p.linkCount === 0 && <span className="badge ml-1 bg-red-100 text-red-800">링크 없음</span>}
              </td>
              <td>{p.categoryName ?? "-"}</td>
              <td className="tabular-nums">
                {p.source === "manual" ? <RecheckPriceForm productId={p.id} price={p.price} /> : won(p.price)}
              </td>
              <td className="text-xs text-neutral-500 tabular-nums">
                {p.prices.map((h) => `${kstDate(h.checkedAt)} ${won(h.price)}`).join(" · ") || "-"}
              </td>
              <td className="tabular-nums">{kstDate(p.lastCheckedAt)}</td>
              <td>
                {p.isAvailable ? (
                  "판매 중"
                ) : (
                  <span className="badge bg-red-100 text-red-800">품절·단종</span>
                )}
              </td>
              <td>
                <form action={setTriedByMeAction.bind(null, p.id, !p.triedByMe)}>
                  <button type="submit" className="btn">
                    {p.triedByMe ? "✔ 써 봄" : "표시"}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pageCount > 1 && (
        <nav aria-label="상품 목록 쪽" className="flex flex-wrap items-center gap-1 text-sm">
          {page > 1 && (
            <Link href={pageHref(query, page - 1)} className="btn">
              이전
            </Link>
          )}
          {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) =>
            n === page ? (
              <span key={n} aria-current="page" className="btn font-semibold">
                {n}
              </span>
            ) : (
              <Link key={n} href={pageHref(query, n)} className="btn">
                {n}
              </Link>
            ),
          )}
          {page < pageCount && (
            <Link href={pageHref(query, page + 1)} className="btn">
              다음
            </Link>
          )}
        </nav>
      )}

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">상품 직접 등록</h2>
        <p className="text-sm text-neutral-500">
          쿠팡 API 최종 승인 전에 쓰는 방법입니다. 상품 페이지를 보고 직접 입력하며, 이미지는 넣지 않습니다.
        </p>
        <ManualProductForm categories={categoryOptions} />
      </section>

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">상품으로 글 만들기</h2>
        <p className="text-sm text-neutral-500">
          글은 &ldquo;상품 수집됨&rdquo; 상태로 만들어지고, 워커가 AI 초안을 씁니다. 초안은 검수 큐에서 확인하고 승인합니다.
        </p>
        <ManualPostForm categories={categoryOptions} topics={topics.map((t) => ({ id: t.id, name: t.title }))} products={postable} />
      </section>
    </div>
  );
}
