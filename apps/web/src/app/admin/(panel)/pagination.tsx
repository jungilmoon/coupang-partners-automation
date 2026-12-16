import Link from "next/link";

/** Page links for admin lists. Server component: hrefFor builds the URL for a page number. */
export function Pagination({
  page,
  pageCount,
  hrefFor,
  label,
}: {
  page: number;
  pageCount: number;
  hrefFor: (page: number) => string;
  label: string;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1 text-sm">
      {page > 1 && (
        <Link href={hrefFor(page - 1)} className="btn">
          이전
        </Link>
      )}
      {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) =>
        n === page ? (
          <span key={n} aria-current="page" className="btn font-semibold">
            {n}
          </span>
        ) : (
          <Link key={n} href={hrefFor(n)} className="btn">
            {n}
          </Link>
        ),
      )}
      {page < pageCount && (
        <Link href={hrefFor(page + 1)} className="btn">
          다음
        </Link>
      )}
    </nav>
  );
}
