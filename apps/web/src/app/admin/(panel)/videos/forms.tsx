"use client";
// Step 11-1: pick a published post and queue its short-form script. The worker calls the LLM.

import { useActionState } from "react";
import { generateVideoScriptAction, type ActionResult } from "../actions";

export function GenerateScriptForm({ posts }: { posts: { id: number; title: string; label: string; disabled: boolean }[] }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(generateVideoScriptAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="flex min-w-72 flex-1 flex-col gap-1 text-sm">
        발행 글
        <select name="postId" required className="input" defaultValue="">
          <option value="" disabled>
            글을 고르세요
          </option>
          {posts.map((p) => (
            <option key={p.id} value={p.id} disabled={p.disabled}>
              {p.title} {p.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className="btn-primary">
        {pending ? "요청 중…" : "영상 대본 만들기"}
      </button>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </form>
  );
}
