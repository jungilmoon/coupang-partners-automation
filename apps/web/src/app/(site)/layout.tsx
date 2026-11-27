import { DISCLOSURE_TEXT } from "@repo/content";
import Link from "next/link";
import { cachedCategories } from "@/lib/public-data";
import { FOOTER_LINKS, NAV, SITE_NAME, SITE_NAME_EN } from "@/lib/site";

async function CategoryMenu() {
  const categories = await cachedCategories();
  return (
    <details className="relative">
      <summary className="cursor-pointer list-none hover:underline">카테고리</summary>
      <ul className="absolute left-0 z-10 mt-2 min-w-32 rounded border border-neutral-200 bg-white p-2 shadow-sm dark:border-neutral-800 dark:bg-neutral-950">
        {categories.map((c) => (
          <li key={c.slug}>
            <Link href={`/c/${c.slug}`} className="block rounded px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-900">
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <Link href="/" className="text-lg font-bold">
            {SITE_NAME} <span className="text-xs font-normal text-neutral-500">{SITE_NAME_EN}</span>
          </Link>
          <nav aria-label="주 메뉴" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <Link href={NAV[0].href} className="hover:underline">
              {NAV[0].label}
            </Link>
            <CategoryMenu />
            {NAV.slice(1).map((n) => (
              <Link key={n.href} href={n.href} className="hover:underline">
                {n.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">{children}</main>
      <footer className="border-t border-neutral-200 text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-6">
          <nav aria-label="사이트 정보" className="flex flex-wrap gap-x-4 gap-y-1">
            {FOOTER_LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="hover:underline">
                {l.label}
              </Link>
            ))}
          </nav>
          <p className="text-xs">{DISCLOSURE_TEXT}</p>
          <p className="text-xs">© {SITE_NAME}</p>
        </div>
      </footer>
    </div>
  );
}
