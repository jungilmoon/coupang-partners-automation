"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** While background work is running, re-renders the server page every `intervalMs` (default 10s). */
export function AutoRefresh({ active, intervalMs = 10_000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs, router]);
  return null;
}
