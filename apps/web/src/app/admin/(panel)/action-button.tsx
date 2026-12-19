"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "./actions";

/**
 * Small button for a bound Server Action that returns an ActionResult.
 * `busy`: work this button started is still running (e.g. a queued upload), so it shows
 * `pendingLabel` and stays disabled. `holdOnSuccess`: after a successful click it keeps showing
 * `pendingLabel` until the page refreshes (the job runs in the background).
 */
export function ActionButton({
  action,
  label,
  pendingLabel = "요청 중…",
  disabled,
  title,
  busy = false,
  holdOnSuccess = false,
}: {
  action: () => Promise<ActionResult>;
  label: string;
  pendingLabel?: string;
  disabled?: boolean;
  title?: string;
  busy?: boolean;
  holdOnSuccess?: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  const [sent, setSent] = useState(false);
  const working = pending || busy || (holdOnSuccess && sent);
  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        className="btn"
        title={title}
        disabled={disabled || working}
        onClick={() =>
          start(async () => {
            const r = await action();
            setResult(r);
            setSent(!r.error);
          })
        }
      >
        {working ? pendingLabel : label}
      </button>
      {result.error && <span className="text-xs text-red-600">{result.error}</span>}
      {result.message && <span className="text-xs text-green-700">{result.message}</span>}
    </span>
  );
}
