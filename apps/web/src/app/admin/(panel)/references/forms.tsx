"use client";
// Step 10: queue a keyword search (5 Shorts analyzed) or one pasted YouTube URL. The worker calls
// YouTube and Gemini; nothing is downloaded.

import { useActionState } from "react";
import { addReferenceUrlAction, searchReferencesAction, type ActionResult } from "../actions";

function Result({ state }: { state: ActionResult }) {
  return (
    <>
      {state.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="w-full text-sm text-green-700">{state.message}</p>}
    </>
  );
}

export function KeywordSearchForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(searchReferencesAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        키워드
        <input name="keyword" required maxLength={50} className="input" placeholder="예: 주방 정리" />
      </label>
      <button type="submit" disabled={pending || disabled} className="btn-primary">
        {pending ? "요청 중…" : "검색해서 5개 분석"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function ReferenceUrlForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(addReferenceUrlAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="flex min-w-72 flex-1 flex-col gap-1 text-sm">
        유튜브 주소
        <input name="url" type="url" required className="input" placeholder="https://www.youtube.com/shorts/..." />
      </label>
      <button type="submit" disabled={pending || disabled} className="btn-primary">
        {pending ? "요청 중…" : "분석"}
      </button>
      <Result state={state} />
    </form>
  );
}
