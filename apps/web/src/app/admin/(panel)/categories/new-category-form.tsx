"use client";

import { useActionState } from "react";
import { createCategoryAction, setCategoryCoupangIdAction, type ActionResult } from "../actions";

/** Coupang best categories, passed from the server page (client code imports @repo/content as types only). */
export type CoupangCategoryOption = { id: number; name: string };

function CoupangSelect({ options, defaultValue }: { options: CoupangCategoryOption[]; defaultValue?: string | null }) {
  return (
    <select name="coupangCategoryId" defaultValue={defaultValue ?? ""} className="input">
      <option value="">연결 안 함</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.id} {o.name}
        </option>
      ))}
    </select>
  );
}

export function NewCategoryForm({ coupangCategories }: { coupangCategories: CoupangCategoryOption[] }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(createCategoryAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        이름
        <input name="name" required maxLength={30} className="input" placeholder="예: 주방가전" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        주소(slug)
        <input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={80} className="input" placeholder="예: kitchen-appliances" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        쿠팡 카테고리
        <CoupangSelect options={coupangCategories} />
      </label>
      <button type="submit" disabled={pending} className="btn-primary">
        추가
      </button>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </form>
  );
}

export function CoupangCategoryForm({
  categoryId,
  current,
  coupangCategories,
}: {
  categoryId: number;
  current: string | null;
  coupangCategories: CoupangCategoryOption[];
}) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(setCategoryCoupangIdAction.bind(null, categoryId), {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-1">
      <CoupangSelect options={coupangCategories} defaultValue={current} />
      <button type="submit" disabled={pending} className="btn">
        {pending ? "…" : "저장"}
      </button>
      {state.error && <span className="w-full text-xs text-red-600">{state.error}</span>}
      {state.message && <span className="w-full text-xs text-green-700">{state.message}</span>}
    </form>
  );
}
