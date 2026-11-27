"use client";

import { useActionState } from "react";
import { createTopicAction, type ActionResult } from "../actions";

export function NewTopicForm({ categories }: { categories: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(createTopicAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        제목
        <input name="title" required className="input" placeholder="예: 전기요 고르는 법" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        키워드
        <input name="keyword" required className="input" placeholder="예: 전기요" />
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
      <button type="submit" disabled={pending} className="btn-primary">
        추가
      </button>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </form>
  );
}
