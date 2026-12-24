"use client";

import type { DraftMatch } from "@repo/content/browser";
import { useState } from "react";

/** Scrolls to the input that holds the match and selects the phrase in it. */
function goTo(m: DraftMatch) {
  const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${m.key}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.setSelectionRange(m.start, m.end);
  el.scrollIntoView({ block: "center" });
}

/** Phrase search over the draft being edited. Sits outside the form, so Enter never saves. */
export function DraftSearch({ query, onQuery, matches }: { query: string; onQuery: (q: string) => void; matches: DraftMatch[] }) {
  const [current, setCurrent] = useState(-1);
  const active = Math.min(current, matches.length - 1);
  const move = (to: number) => {
    if (matches.length === 0) return;
    const next = (to + matches.length) % matches.length;
    setCurrent(next);
    goTo(matches[next]!);
  };

  return (
    <search className="sticky top-14 z-10 flex flex-col gap-2 rounded border border-neutral-300 bg-background p-2 text-sm dark:border-neutral-700">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="이 글에서 문구 찾기"
          placeholder="이 글에서 문구 찾기 (예: 무조건)"
          className="input min-w-0 flex-1"
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
            setCurrent(-1);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            // Otherwise the same Enter lands in the focused field and overwrites the selected phrase.
            e.preventDefault();
            move(e.shiftKey ? Math.max(active, 0) - 1 : active + 1);
          }}
        />
        {query.trim() && (
          <>
            <span aria-live="polite">{matches.length === 0 ? "없음" : `${active >= 0 ? `${active + 1}/` : ""}${matches.length}건`}</span>
            <button type="button" className="btn" disabled={matches.length === 0} onClick={() => move(Math.max(active, 0) - 1)}>
              이전
            </button>
            <button type="button" className="btn" disabled={matches.length === 0} onClick={() => move(active + 1)}>
              다음
            </button>
          </>
        )}
      </div>
      {matches.length > 0 && (
        <ul className="max-h-40 overflow-y-auto">
          {matches.map((m, i) => (
            <li key={`${m.key}-${m.start}`}>
              <button
                type="button"
                className={`w-full rounded px-1 py-0.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${i === active ? "bg-neutral-100 dark:bg-neutral-800" : ""}`}
                onClick={() => move(i)}
              >
                <span className="mr-2 text-xs text-neutral-500">{m.label}</span>
                {m.before}
                <mark>{m.match}</mark>
                {m.after}
              </button>
            </li>
          ))}
        </ul>
      )}
    </search>
  );
}
