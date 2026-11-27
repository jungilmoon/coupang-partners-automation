"use client";

import { useState, useTransition } from "react";
import { changePostStatusAction } from "../actions";

export function StatusButton({ postId, to, label }: { postId: number; to: string; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <span className="flex flex-col">
      <button
        type="button"
        className="btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await changePostStatusAction(postId, to);
            setError(r.error);
          })
        }
      >
        {label}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
