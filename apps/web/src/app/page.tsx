import { DISCLOSURE_TEXT } from "@repo/content";

// Placeholder home page. The real reader site is built in step 6.
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-2xl font-semibold">구매 가이드 (준비 중)</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">{DISCLOSURE_TEXT}</p>
    </main>
  );
}
