"use client";

import { useActionState } from "react";
import { rescheduleAction, type ActionResult } from "../actions";

/** Change a scheduled post's publish time (KST). Must be in the future and within the daily limit. */
export function RescheduleForm({ postId, current }: { postId: number; current: string }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(rescheduleAction.bind(null, postId), {});
  return (
    <form action={action} className="flex flex-col gap-1">
      <span className="flex gap-1">
        <input type="datetime-local" name="at" defaultValue={current} required className="input py-1 text-xs" aria-label="예약 시각(KST)" />
        <button type="submit" disabled={pending} className="btn">
          예약 변경
        </button>
      </span>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
      {state.message && <span className="text-xs text-green-700">{state.message}</span>}
    </form>
  );
}
