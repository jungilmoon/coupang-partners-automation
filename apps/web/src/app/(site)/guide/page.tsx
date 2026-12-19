import { GUIDE_PAGE_SIZES, pageGuides } from "@repo/content";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PostList } from "@/components/post-list";
import { getDb } from "@/lib/db";
import { cachedGuidePage } from "@/lib/public-data";

type Search = PageProps<"/guide">["searchParams"];

const first = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** A search result page is thin: keep it (and deeper pages) out of the index; /guide itself stays. */
export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const sp = await searchParams;
  const listOnly = !first(sp.q).trim() && !first(sp.page) && !first(sp.per);
  return {
    title: "구매 가이드",
    description: "고르는 기준과 비교표로 정리한 구매 가이드 목록",
    alternates: { canonical: "/guide" },
    ...(listOnly ? {} : { robots: { index: false, follow: true } }),
  };
}

function hrefFor({ q, page, per }: { q: string; page: number; per: number }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (per !== 20) params.set("per", String(per));
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/guide?${s}` : "/guide";
}

async function GuideList({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const q = first(sp.q).trim().slice(0, 50);
  // Bounded before they become cache keys (a crawler's random numbers must not grow the cache).
  const page = Math.min(Math.max(Number.parseInt(first(sp.page), 10) || 1, 1), 500);
  const rawPer = Number.parseInt(first(sp.per), 10);
  const per = (GUIDE_PAGE_SIZES as readonly number[]).includes(rawPer) ? rawPer : 20;
  // DB only: a visitor's search never calls the Coupang API. The plain list is cached.
  const r = q ? await pageGuides(getDb(), { q, page, perPage: per }) : await cachedGuidePage(page, per);
  return (
    <div className="flex flex-col gap-4">
      <form action="/guide" role="search" className="flex flex-wrap gap-2">
        <label htmlFor="guide-q" className="sr-only">
          가이드 검색
        </label>
        <input id="guide-q" name="q" type="search" defaultValue={r.q} maxLength={50} className="input min-w-0 flex-1" placeholder="예: 물티슈, 에어프라이어" />
        {r.perPage !== 20 && <input type="hidden" name="per" value={r.perPage} />}
        <button type="submit" className="btn-primary">
          검색
        </button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600 dark:text-neutral-400">
        <p>
          {r.q ? <>&ldquo;{r.q}&rdquo; 검색 결과 </> : "전체 "}
          {r.total}개
          {r.q && (
            <Link href={hrefFor({ q: "", page: 1, per: r.perPage })} className="ml-2 underline">
              검색 지우기
            </Link>
          )}
        </p>
        <p className="flex items-center gap-1">
          <span>한 화면에</span>
          {GUIDE_PAGE_SIZES.map((n) =>
            n === r.perPage ? (
              <span key={n} aria-current="true" className="rounded border border-neutral-400 px-2 py-0.5 font-semibold dark:border-neutral-500">
                {n}개
              </span>
            ) : (
              <Link key={n} href={hrefFor({ q: r.q, page: 1, per: n })} className="rounded px-2 py-0.5 hover:underline">
                {n}개
              </Link>
            ),
          )}
        </p>
      </div>
      <PostList posts={r.posts} empty={r.q ? "일치하는 가이드가 없습니다. 다른 단어로 찾아보세요." : "아직 발행된 가이드가 없습니다."} />
      {r.pageCount > 1 && (
        <nav aria-label="가이드 페이지" className="flex flex-wrap items-center justify-center gap-1 text-sm">
          {r.page > 1 && (
            <Link href={hrefFor({ q: r.q, page: r.page - 1, per: r.perPage })} className="btn">
              이전
            </Link>
          )}
          {pageWindow(r.page, r.pageCount).map((n, i) =>
            n === null ? (
              <span key={`gap-${i}`} className="px-1 text-neutral-500">
                …
              </span>
            ) : n === r.page ? (
              <span key={n} aria-current="page" className="btn font-semibold">
                {n}
              </span>
            ) : (
              <Link key={n} href={hrefFor({ q: r.q, page: n, per: r.perPage })} className="btn">
                {n}
              </Link>
            ),
          )}
          {r.page < r.pageCount && (
            <Link href={hrefFor({ q: r.q, page: r.page + 1, per: r.perPage })} className="btn">
              다음
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

/** 1 … 4 5 [6] 7 8 … 20: the first, the last and two on each side of the current page. */
function pageWindow(page: number, count: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let n = 1; n <= count; n++) {
    if (n === 1 || n === count || Math.abs(n - page) <= 2) out.push(n);
    else if (out.at(-1) !== null) out.push(null);
  }
  return out;
}

export default function GuideIndex({ searchParams }: PageProps<"/guide">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">구매 가이드</h1>
      <Suspense fallback={<p className="text-sm text-neutral-500">불러오는 중…</p>}>
        <GuideList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
