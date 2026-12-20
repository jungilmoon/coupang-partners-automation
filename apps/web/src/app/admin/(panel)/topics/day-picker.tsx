"use client";

import { useRouter } from "next/navigation";

/** Picking a day opens it right away (no separate button). */
export function DayPicker({ value, min, max, status }: { value?: string; min?: string; max?: string; status?: string }) {
  const router = useRouter();
  return (
    <input
      type="date"
      defaultValue={value ?? ""}
      min={min}
      max={max}
      className="input py-0.5"
      aria-label="날짜 고르기"
      onChange={(e) => {
        const date = e.currentTarget.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        const q = new URLSearchParams({ date });
        if (status) q.set("status", status);
        router.push(`/admin/topics?${q}`);
      }}
    />
  );
}
