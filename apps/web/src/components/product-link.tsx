// The only way a reader leaves for Coupang: a plain <a> they click. Never a redirect, popup or
// prefetched Next <Link>. /go records the click and then 302s (step 6).
const goHref = (linkId: number, postId: number | null) => (postId === null ? `/go/${linkId}` : `/go/${linkId}?p=${postId}`);

export function ProductLink({ linkId, postId, label = "쿠팡에서 보기" }: { linkId: number; postId: number | null; label?: string }) {
  const href = goHref(linkId, postId);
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

/**
 * The product image (Coupang API URL only). Clickable with the same /go rules as ProductLink when
 * the product has a link; a plain image otherwise (sold out, no link yet).
 */
export function ProductImage({
  src,
  alt,
  size,
  linkId,
  postId,
  className = "",
}: {
  src: string;
  alt: string;
  size: number;
  linkId: number | null;
  postId: number | null;
  className?: string;
}) {
  // eslint-disable-next-line @next/next/no-img-element
  const img = <img src={src} alt={alt} width={size} height={size} loading="lazy" className={`aspect-square object-contain ${className}`} />;
  if (linkId === null) return img;
  return (
    <a href={goHref(linkId, postId)} rel="sponsored nofollow" target="_blank" className="block shrink-0" aria-label={`${alt} 쿠팡에서 보기`}>
      {img}
    </a>
  );
}
