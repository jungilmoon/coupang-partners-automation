"use client";

import { useActionState } from "react";
import { addTopicKeywordAction, type ActionResult } from "../../actions";

export function NewKeywordForm({ list, categories }: { list: string; categories: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(addTopicKeywordAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="list" value={list} />
      <label className="flex flex-col gap-1 text-sm">
        키워드
        <input name="keyword" required maxLength={50} className="input" placeholder="예: 김서림 방지 천" />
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
