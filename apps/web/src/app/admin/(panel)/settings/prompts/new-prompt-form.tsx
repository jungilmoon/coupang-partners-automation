"use client";

import { useActionState } from "react";
import { createPromptVersionAction, type ActionResult } from "../../actions";

export function NewPromptForm({ postType, initialBody }: { postType: string; initialBody: string }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(createPromptVersionAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="postType" value={postType} />
      <textarea name="body" defaultValue={initialBody} className="input min-h-80 font-mono text-xs" />
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="text-sm text-green-700">{state.message}</p>}
      <button type="submit" disabled={pending} className="btn-primary self-start">
        새 버전으로 저장
      </button>
    </form>
  );
}
