"use client";
// Step 11-1: pick a published post and queue its short-form script. The worker calls the LLM.

import { NEW_VIDEO_STYLES, VIDEO_STYLE_LABELS, type VideoStyle } from "@repo/content/browser";
import { useActionState } from "react";
import { generateVideoScriptAction, type ActionResult } from "../actions";

export function GenerateScriptForm({ posts, defaultStyle }: { defaultStyle: VideoStyle; posts: { id: number; title: string; label: string; disabled: boolean }[] }) {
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
      <label className="flex flex-col gap-1 text-sm">
        영상 방식
        {/* key: follows the saved setting when it changes above. */}
        <select key={defaultStyle} name="style" className="input" defaultValue={defaultStyle}>
          {NEW_VIDEO_STYLES.map((s) => (
            <option key={s} value={s}>
              {VIDEO_STYLE_LABELS[s]}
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
