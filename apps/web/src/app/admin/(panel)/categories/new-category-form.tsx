"use client";

import { useActionState } from "react";
import { createCategoryAction, type ActionResult } from "../actions";

export function NewCategoryForm() {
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
      <button type="submit" disabled={pending} className="btn-primary">
        추가
      </button>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </form>
  );
}
