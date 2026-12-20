import { groupTopicsByDay, listTopicDays, listTopics } from "@repo/content";
import { TOPIC_SOURCE_LABELS, TOPIC_STATUSES, TOPIC_STATUS_LABELS, schema, type TopicStatus } from "@repo/db";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../action-button";
import { collectTopicAction, rescoreTopicsAction, setTopicStatusAction } from "../actions";
import { NewTopicForm } from "./new-topic-form";

export const metadata = { title: "주제" };

const ACTIONS: { to: TopicStatus; label: string }[] = [
  { to: "approved", label: "승인" },
  { to: "held", label: "보류" },
  { to: "rejected", label: "제외" },
];

export default async function TopicsPage({ searchParams }: PageProps<"/admin/topics">) {
  await requireAdmin();
  const { status, date } = await searchParams;
  const filter = (TOPIC_STATUSES as readonly string[]).includes(String(status)) ? (status as TopicStatus) : undefined;
  // Default: only the latest day with topics (operator request, 2026-12-20); "all" shows every day.
  const showAll = date === "all";
  const db = getDb();
  const [days, categories] = await Promise.all([
    listTopicDays(db, { status: filter, limit: 1000 }),
    db.select({ id: schema.categories.id, name: schema.categories.name }).from(schema.categories),
  ]);
  const picked = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  const day = showAll ? undefined : (picked ?? days[0]?.date);
  const topics = showAll || day ? await listTopics(db, { status: filter, date: day }) : [];
  const groups = groupTopicsByDay(topics);
  // Days are newest first: "older" is the next day in the list, "newer" the previous one.
  const at = day ? days.findIndex((d) => d.date === day) : -1;
  const older = at >= 0 ? days[at + 1]?.date : day ? days.find((d) => d.date < day)?.date : undefined;
  const newer = at > 0 ? days[at - 1]?.date : at < 0 && day ? [...days].reverse().find((d) => d.date > day)?.date : undefined;
  const chip = (active: boolean) =>
    `rounded border px-2 py-0.5 ${active ? "border-neutral-800 bg-neutral-800 text-white dark:border-neutral-200 dark:bg-neutral-200 dark:text-neutral-900" : "border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"}`;
  const href = (s: TopicStatus | undefined, d: string | undefined) => {
    const q = new URLSearchParams();
    if (s) q.set("status", s);
    if (d) q.set("date", d);
    const qs = q.toString();
    return qs ? `/admin/topics?${qs}` : "/admin/topics";
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">주제 후보</h1>
      <nav className="flex gap-3 text-sm">
        <Link href={href(undefined, showAll ? "all" : picked)} className={!filter ? "font-semibold" : ""}>
          전체
        </Link>
        {TOPIC_STATUSES.map((s) => (
          <Link key={s} href={href(s, showAll ? "all" : picked)} className={filter === s ? "font-semibold" : ""}>
            {TOPIC_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="만든 날">
        <span className="text-neutral-500">만든 날</span>
        {older ? (
          <Link href={href(filter, older)} className={chip(false)}>
            ◀ 이전 날
          </Link>
        ) : (
          <span className={`${chip(false)} opacity-40`}>◀ 이전 날</span>
        )}
        <form method="get" action="/admin/topics" className="flex items-center gap-1">
          {filter && <input type="hidden" name="status" value={filter} />}
          <input type="date" name="date" defaultValue={day ?? ""} max={days[0]?.date} min={days.at(-1)?.date} className="input py-0.5" aria-label="날짜 고르기" />
          <button type="submit" className="btn">
            보기
          </button>
        </form>
        {newer ? (
          <Link href={href(filter, newer)} className={chip(false)}>
            다음 날 ▶
          </Link>
        ) : (
          <span className={`${chip(false)} opacity-40`}>다음 날 ▶</span>
        )}
        <Link href={href(filter, undefined)} className={chip(!showAll && !picked)}>
          최근 날
        </Link>
        <Link href={href(filter, "all")} className={chip(showAll)}>
          모든 날
        </Link>
        <span className="text-neutral-500">주제가 있는 날 {days.length}일</span>
      </nav>
      {groups.length === 0 && <p className="text-sm text-neutral-500">이 조건의 주제가 없습니다.</p>}
      {groups.map((g) => (
        <section key={g.date} className="flex flex-col gap-2">
          <h2 className="font-semibold">
            {dayLabel(g.date)} <span className="text-sm font-normal text-neutral-500">· {g.topics.length}개</span>
          </h2>
          <table className="table-admin">
            <thead>
              <tr>
                <th className="whitespace-nowrap">번호</th>
                <th>주제</th>
                <th>키워드</th>
                <th className="whitespace-nowrap">카테고리</th>
                <th>출처</th>
                <th>점수</th>
                <th>상태</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {g.topics.map((t) => (
                <tr key={t.id}>
                  <td className="tabular-nums text-neutral-500">#{t.id}</td>
                  <td>{t.title}</td>
                  <td>{t.keyword}</td>
                  <td>{t.categoryName ?? "-"}</td>
                  <td>{TOPIC_SOURCE_LABELS[t.source]}</td>
                  <td className="tabular-nums">
                    {t.score.toFixed(2)}
                    {t.scoreReason && <span className="block text-xs text-neutral-500">{t.scoreReason}</span>}
                  </td>
                  <td>
                    {TOPIC_STATUS_LABELS[t.status]}
                    {t.autoApprovedAt && (
                      <span className="badge ml-1 bg-purple-100 text-purple-800" title="08:00 주제 추천이 한도 설정에 따라 자동으로 승인했습니다">
                        자동
                      </span>
                    )}
                  </td>
                  <td className="flex flex-wrap gap-1">
                    {ACTIONS.filter((a) => a.to !== t.status).map((a) => (
                      <form key={a.to} action={setTopicStatusAction.bind(null, t.id, a.to)}>
                        <button type="submit" className="btn">
                          {a.label}
                        </button>
                      </form>
                    ))}
                    <ActionButton
                      action={collectTopicAction.bind(null, t.id)}
                      label="상품 수집"
                      disabled={t.status !== "approved"}
                      title={t.status === "approved" ? "워커가 쿠팡에서 상품을 모으고 딥링크를 만듭니다" : "승인한 주제만 수집할 수 있습니다"}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <div className="flex items-center gap-2 text-sm">
        <ActionButton action={rescoreTopicsAction} label="성과 반영해 점수 다시 계산" pendingLabel="계산 중…" />
        <span className="text-xs text-neutral-500">대기 주제 점수 = 원래 점수 + 0.3 × 지난 14일 카테고리 사이트 성과 + 0.2 × 영상 성과(최대 1). 매일 08:00 주제 추천과 매주 월요일 06:00 주간 성과 반영 때 자동 계산됩니다.</span>
      </div>
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">주제 직접 추가</h2>
        <NewTopicForm categories={categories} />
      </section>
    </div>
  );
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** "2026-12-20" → "12월 20일(일)". */
function dayLabel(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(`${date}T12:00:00+09:00`).getUTCDay()];
  return `${m}월 ${d}일(${weekday})`;
}
