import { listProducts } from "@repo/content";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { setTriedByMeAction } from "../actions";

export const metadata = { title: "상품" };

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const kstDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(d) : "-";

export default async function ProductsPage() {
  await requireAdmin();
  const products = await listProducts(getDb(), {});

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">상품 풀</h1>
      <p className="text-sm text-neutral-500">가격은 워커가 쿠팡 API에서 받아 온 DB 값입니다. 여기서는 수정할 수 없습니다.</p>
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
          {products.map((p) => (
            <tr key={p.id}>
              <td>
                {p.name}
                {p.isRocket && <span className="badge ml-1 bg-blue-100 text-blue-800">로켓</span>}
              </td>
              <td>{p.categoryName ?? "-"}</td>
              <td className="tabular-nums">{won(p.price)}</td>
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
    </div>
  );
}
