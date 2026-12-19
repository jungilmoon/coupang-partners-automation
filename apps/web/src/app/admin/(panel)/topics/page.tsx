import { listTopics } from "@repo/content";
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
  const { status } = await searchParams;
  const filter = (TOPIC_STATUSES as readonly string[]).includes(String(status)) ? (status as TopicStatus) : undefined;
  const db = getDb();
  const [topics, categories] = await Promise.all([
    listTopics(db, { status: filter }),
    db.select({ id: schema.categories.id, name: schema.categories.name }).from(schema.categories),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">주제 후보</h1>
      <nav className="flex gap-3 text-sm">
        <Link href="/admin/topics" className={!filter ? "font-semibold" : ""}>
          전체
        </Link>
        {TOPIC_STATUSES.map((s) => (
          <Link key={s} href={`/admin/topics?status=${s}`} className={filter === s ? "font-semibold" : ""}>
            {TOPIC_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      <table className="table-admin">
        <thead>
          <tr>
            <th>주제</th>
            <th>키워드</th>
            <th>카테고리</th>
            <th>출처</th>
            <th>점수</th>
            <th>상태</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {topics.map((t) => (
            <tr key={t.id}>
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
