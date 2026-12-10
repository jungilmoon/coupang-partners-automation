import { COUPANG_BEST_CATEGORIES, listCategoryOptions } from "@repo/content";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { CoupangCategoryForm, NewCategoryForm } from "./new-category-form";

export const metadata = { title: "카테고리" };

export default async function CategoriesPage() {
  await requireAdmin();
  const categories = await listCategoryOptions(getDb());
  const coupangCategories = COUPANG_BEST_CATEGORIES.map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">카테고리</h1>
      <p className="text-sm text-neutral-500">
        주소(slug)는 독자 사이트의 <code>/category/주소</code>가 됩니다. 영문 소문자, 숫자, 하이픈만 쓸 수 있고 만든 뒤에는 바꾸지 않는 것이 좋습니다.
      </p>
      <p className="text-sm text-neutral-500">
        쿠팡 카테고리를 연결하면 매일 08:00 주제 추천이 그 카테고리의 쿠팡 베스트 상품을 하루 한 번 조회하고, 시즌 키워드도 이 카테고리로 들어옵니다. 한 쿠팡 카테고리는 한 곳에만 연결할 수 있습니다.
      </p>
      <table className="table-admin">
        <thead>
          <tr>
            <th>이름</th>
            <th>주소</th>
            <th>상품 수</th>
            <th>쿠팡 카테고리</th>
          </tr>
        </thead>
        <tbody>
          {categories.length === 0 && (
            <tr>
              <td colSpan={4} className="text-neutral-500">
                아직 카테고리가 없습니다. 아래에서 추가하세요.
              </td>
            </tr>
          )}
          {categories.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td>
                <code>{c.slug}</code>
              </td>
              <td className="tabular-nums">{c.productCount}</td>
              <td>
                <CoupangCategoryForm categoryId={c.id} current={c.coupangCategoryId} coupangCategories={coupangCategories} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="mt-4 font-semibold">카테고리 추가</h2>
      <NewCategoryForm coupangCategories={coupangCategories} />
    </div>
  );
}
