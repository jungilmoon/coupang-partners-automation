// The only way a reader leaves for Coupang: a plain <a> they click. Never a redirect, popup or
// prefetched Next <Link>. /go records the click and then 302s (step 6).
export function ProductLink({ linkId, postId, label = "쿠팡에서 보기" }: { linkId: number; postId: number | null; label?: string }) {
  const href = postId === null ? `/go/${linkId}` : `/go/${linkId}?p=${postId}`;
  return (
    <a
      href={href}
      rel="sponsored nofollow"
      target="_blank"
      className="inline-flex items-center justify-center rounded bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900"
    >
      {label}
    </a>
  );
}
