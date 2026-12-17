"use client";
// Step 9-2: products typed in by an admin from the Coupang page (no scraping, no images).

import Link from "next/link";
import { useActionState } from "react";
import {
  addManualProductAction,
  createManualPostAction,
  recheckPriceAction,
  type ActionResult,
} from "../actions";

type Option = { id: number; name: string };

function Result({ state }: { state: ActionResult }) {
  return (
    <>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </>
  );
}

export function ManualProductForm({ categories }: { categories: Option[] }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(addManualProductAction, {});
  if (categories.length === 0) {
    return (
      <p className="text-sm text-neutral-500">
        먼저 <Link href="/admin/categories" className="underline">카테고리</Link>를 하나 이상 만드세요.
      </p>
    );
  }
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        쿠팡 상품 주소
        <input name="productUrl" type="url" required className="input" placeholder="https://www.coupang.com/vp/products/1234567890?itemId=..." />
        <span className="text-xs text-neutral-500">브라우저 주소창의 상품 페이지 주소. 상품 번호를 알아내는 데만 씁니다.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        파트너스 링크
        <input name="partnersUrl" type="url" required className="input" placeholder="https://link.coupang.com/a/xxxxx" />
        <span className="text-xs text-neutral-500">쿠팡 파트너스 사이트의 &ldquo;링크 생성&rdquo;으로 만든 단축 링크(link.coupang.com 또는 coupa.ng).</span>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        상품명
        <input name="name" required minLength={2} maxLength={200} className="input" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        가격(원)
        <input name="price" required inputMode="numeric" className="input" placeholder="예: 39900" />
        <span className="text-xs text-neutral-500">지금 상품 페이지에 보이는 판매가. 오늘 날짜가 가격 기준일이 됩니다.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        카테고리
        <select name="categoryId" required className="input">
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="isRocket" /> 로켓배송
      </label>
      <div className="flex items-end sm:justify-end">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "등록 중…" : "상품 등록"}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function RecheckPriceForm({ productId, price, onSaved }: { productId: number; price: number; onSaved?: () => void }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(async (prev, formData) => {
    const result = await recheckPriceAction(productId, prev, formData);
    if (result.ok) onSaved?.();
    return result;
  }, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-1">
      <input name="price" defaultValue={price} inputMode="numeric" aria-label="확인한 가격" className="input w-24" />
      <label className="flex items-center gap-1 text-xs">
        <input type="checkbox" name="soldOut" /> 품절
      </label>
      <button type="submit" disabled={pending} className="btn">
        {pending ? "…" : "가격 확인"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function ManualPostForm({
  categories,
  topics,
  products,
}: {
  categories: Option[];
  topics: Option[];
  products: (Option & { categoryName: string | null; price: number })[];
}) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(createManualPostAction, {});
  if (products.length < 2) {
    return <p className="text-sm text-neutral-500">링크가 있고 가격을 확인한 판매 중 상품이 2개 이상 있어야 글을 만들 수 있습니다.</p>;
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          글 제목
          <input name="title" required minLength={5} maxLength={100} className="input" placeholder="예: 에어프라이어 고르는 법" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          카테고리
          <select name="categoryId" required className="input">
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          주제 연결(선택)
          <select name="topicId" className="input" defaultValue="">
            <option value="">연결 안 함</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1">상품 2~5개 (체크한 순서가 아니라 목록 순서가 순위가 됩니다)</legend>
        {products.map((p) => (
          <label key={p.id} className="flex items-center gap-2">
            <input type="checkbox" name="productIds" value={p.id} />
            <span>
              {p.name} <span className="text-neutral-500">· {p.categoryName ?? "-"} · {p.price.toLocaleString("ko-KR")}원</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "만드는 중…" : "글 만들기 + 초안 요청"}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}
