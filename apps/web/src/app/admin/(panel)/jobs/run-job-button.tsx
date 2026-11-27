"use client";

import { useState, useTransition } from "react";
import { runJobAction, type ActionResult } from "../actions";

export function RunJobButton({ name }: { name: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  return (
    <span className="flex flex-col gap-1">
      <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setResult(await runJobAction(name)))}>
        {pending ? "요청 중…" : "지금 실행"}
      </button>
      {result.error && <span className="text-xs text-red-600">{result.error}</span>}
      {result.message && <span className="text-xs text-green-700">{result.message}</span>}
    </span>
  );
}
