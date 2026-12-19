"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "../actions";

/** A read-only text the operator pastes into TikTok or Naver Clip, with a copy button. */
export function CopyText({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">{label}</span>
        <button
          type="button"
          className="btn text-xs"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setFailed(false);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setFailed(true);
            }
          }}
        >
          {copied ? "복사됨" : "복사"}
        </button>
      </div>
      <textarea readOnly value={text} rows={7} className="input w-full resize-y font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      {failed && <span className="text-xs text-red-600">복사하지 못했습니다. 글을 눌러 전체 선택한 뒤 직접 복사하세요.</span>}
    </div>
  );
}

/** "올렸어요": the post link (optional) and the record button for one hand-posted platform. */
export function ManualPostForm({
  action,
  label,
  placeholder,
}: {
  action: (url: string) => Promise<ActionResult>;
  label: string;
  placeholder: string;
}) {
  const [url, setUrl] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setResult(await action(url)));
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={500}
          placeholder={placeholder}
          aria-label={`${label} 게시물 주소(선택)`}
          className="input min-w-0 flex-1 text-xs"
        />
        <button type="submit" className="btn text-xs" disabled={pending}>
          {pending ? "기록 중…" : label}
        </button>
      </div>
      {result.error && <span className="text-xs text-red-600">{result.error}</span>}
      {result.message && <span className="text-xs text-green-700">{result.message}</span>}
    </form>
  );
}

/** Step 14: the current views of a hand-posted TikTok / Naver Clip post (no API for those). */
export function ManualViewsForm({ action, current }: { action: (views: string) => Promise<ActionResult>; current: string | null }) {
  const [views, setViews] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  return (
    <form
      className="flex w-full flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await action(views);
          setResult(r);
          if (!r.error) setViews("");
        });
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-neutral-500">조회수{current ? `: ${current}` : ""}</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={views}
          onChange={(e) => setViews(e.target.value)}
          placeholder="지금 조회수"
          aria-label="지금 조회수"
          className="input w-28 text-xs"
        />
        <button type="submit" className="btn text-xs" disabled={pending || views === ""}>
          {pending ? "저장 중…" : "조회수 저장"}
        </button>
      </div>
      {result.error && <span className="text-xs text-red-600">{result.error}</span>}
      {result.message && <span className="text-xs text-green-700">{result.message}</span>}
    </form>
  );
}
