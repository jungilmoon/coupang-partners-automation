"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * The header's 카테고리 menu. A plain <details> stays open after a client-side navigation (the
 * layout is kept), so this closes it when a category is picked, on a click outside, and on Esc.
 */
export function CategoryDropdown({ categories }: { categories: { slug: string; name: string }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = () => ref.current?.removeAttribute("open");
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <details ref={ref} className="relative">
      <summary className="cursor-pointer list-none hover:underline">카테고리</summary>
      <ul className="absolute left-0 z-10 mt-2 min-w-32 rounded border border-neutral-200 bg-white p-2 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
        {categories.map((c) => (
          <li key={c.slug}>
            <Link
              href={`/c/${c.slug}`}
              onClick={() => ref.current?.removeAttribute("open")}
              className="block rounded px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-900"
            >
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
