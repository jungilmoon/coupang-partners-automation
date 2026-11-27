"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "./actions";

/** Small button for a bound Server Action that returns an ActionResult. */
export function ActionButton({
  action,
  label,
  pendingLabel = "요청 중…",
  disabled,
  title,
}: {
  action: () => Promise<ActionResult>;
  label: string;
  pendingLabel?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  return (
    <span className="flex flex-col gap-1">
      <button type="button" className="btn" title={title} disabled={disabled || pending} onClick={() => start(async () => setResult(await action()))}>
        {pending ? pendingLabel : label}
      </button>
      {result.error && <span className="text-xs text-red-600">{result.error}</span>}
      {result.message && <span className="text-xs text-green-700">{result.message}</span>}
    </span>
  );
}
