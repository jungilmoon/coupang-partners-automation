import { kstDate, listCategoryOptions, listTopicKeywords } from "@repo/content";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../../action-button";
import { setTopicKeywordEnabledAction } from "../../actions";
import { DeleteKeywordButton } from "./delete-keyword-button";
import { NewKeywordForm } from "./new-keyword-form";

export const metadata = { title: "추천 키워드" };

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export default async function TopicKeywordsPage({ searchParams }: PageProps<"/admin/topics/keywords">) {
  const admin = await requireAdmin();
  const canEdit = admin.role === "operator";
  const { list: raw } = await searchParams;
  const now = new Date();
  const thisMonth = Number(kstDate(now).slice(5, 7));
  const asMonth = Number(raw);
  const list = raw === "evergreen" ? "evergreen" : Number.isInteger(asMonth) && asMonth >= 1 && asMonth <= 12 ? String(asMonth) : String(thisMonth);
  const db = getDb();
  const [all, categories] = await Promise.all([
    listTopicKeywords(db),
    listCategoryOptions(db),
  ]);
  const inList = (k: (typeof all)[number], l: string) => (l === "evergreen" ? k.kind === "evergreen" : k.kind === "season" && k.month === Number(l));
  const rows = all.filter((k) => inList(k, list));
  const count = (l: string) => all.filter((k) => inList(k, l) && k.enabled).length;
  const chip = (active: boolean) =>
    `rounded border px-2 py-0.5 ${active ? "border-neutral-800 bg-neutral-800 text-white dark:border-neutral-200 dark:bg-neutral-200 dark:text-neutral-900" : "border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"}`;
  const title = list === "evergreen" ? "상시 키워드" : `${list}월 시즌 키워드`;
  const recentLimit = now.getTime() - 30 * 24 * 3_600_000;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="/admin/topics" className="text-sm text-neutral-500 hover:underline">
          ← 주제 후보
        </Link>
        <h1 className="text-xl font-semibold">추천 키워드</h1>
        <p className="text-sm text-neutral-500">
          매일 08:00 주제 추천은 이번 달 시즌 키워드(위에서부터) → 쿠팡 베스트(3만 원 이하) → 상시 키워드 순서로 주제 후보를 만듭니다. 최근 30일 안에 주제로 쓴 키워드는 건너뜁니다. 바꾼 내용은 다음 08:00 추천부터 반영됩니다.
        </p>
      </div>
      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="목록">
        {MONTHS.map((m) => (
          <Link key={m} href={`/admin/topics/keywords?list=${m}`} className={chip(list === String(m))}>
            {m}월{m === thisMonth && " (이번 달)"} · {count(String(m))}
          </Link>
        ))}
        <Link href="/admin/topics/keywords?list=evergreen" className={chip(list === "evergreen")}>
          상시 · {count("evergreen")}
        </Link>
      </nav>
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">
          {title} <span className="text-sm font-normal text-neutral-500">· 사용 {rows.filter((r) => r.enabled).length}개 / 전체 {rows.length}개</span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-neutral-500">키워드가 없습니다.</p>
        ) : (
          <table className="table-admin">
            <thead>
              <tr>
                <th className="whitespace-nowrap">순서</th>
                <th>키워드</th>
                <th className="whitespace-nowrap">카테고리</th>
                <th>상태</th>
                <th className="whitespace-nowrap">최근 주제</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((k, i) => (
                <tr key={k.id} className={k.enabled ? "" : "opacity-50"}>
                  <td className="tabular-nums text-neutral-500">{i + 1}</td>
                  <td>{k.keyword}</td>
                  <td>
                    {k.categoryName ?? (
                      <span className="text-amber-700" title="카테고리가 없으면 주제는 만들어지지만 자동 승인되지 않습니다">
                        없음
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {k.enabled ? "사용" : "쉬는 중"}
                    {k.lastSuggestedAt && (
                      <span className="badge ml-1 bg-blue-100 text-blue-800" title="이 키워드로 주제가 추천된 적이 있습니다">
                        추천됨
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap tabular-nums text-neutral-500">
                    {k.lastSuggestedAt ? (
                      <>
                        {kstDate(k.lastSuggestedAt)}
                        {k.lastSuggestedAt.getTime() > recentLimit && <span className="block text-xs">30일 동안 건너뜀</span>}
                      </>
                    ) : (
                      "-"
                    )}
                  </td>
                  {canEdit && (
                    <td className="flex flex-wrap gap-1">
                      <ActionButton action={setTopicKeywordEnabledAction.bind(null, k.id, !k.enabled)} label={k.enabled ? "끄기" : "켜기"} pendingLabel="바꾸는 중…" />
                      <DeleteKeywordButton id={k.id} keyword={k.keyword} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {canEdit ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{title}에 추가</h2>
          <p className="text-xs text-neutral-500">새 키워드는 목록 맨 뒤에 붙습니다. 3만 원 이하 상품이 3개 이상 나오는 키워드여야 글이 만들어집니다.</p>
          <NewKeywordForm list={list} categories={categories} />
        </section>
      ) : (
        <p className="text-sm text-neutral-500">키워드를 바꾸려면 운영자 권한이 필요합니다.</p>
      )}
    </div>
  );
}
