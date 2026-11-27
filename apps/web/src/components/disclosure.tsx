import { DISCLOSURE_TEXT } from "@repo/content";

/**
 * Mandatory Coupang Partners disclosure. Place it directly under the <h1> of every page that shows
 * product links (guide/review articles, category, search). Never retype the sentence.
 */
export function Disclosure() {
  return (
    <p className="rounded border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
      {DISCLOSURE_TEXT}
    </p>
  );
}
