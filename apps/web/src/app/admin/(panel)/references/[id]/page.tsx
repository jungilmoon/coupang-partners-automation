import { getReference, youtubeWatchUrl, type ReferenceAnalysis } from "@repo/content";
import { REFERENCE_SOURCE_LABELS, REFERENCE_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../../action-button";
import { retryReferenceAction } from "../../actions";

export const metadata = { title: "레퍼런스 분석서" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[10rem_1fr]">
      <dt className="text-sm font-medium text-neutral-500">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

export default async function ReferencePage({ params }: PageProps<"/admin/references/[id]">) {
  await requireAdmin("operator");
  await connection();
  const id = Number.parseInt((await params).id, 10);
  if (!Number.isInteger(id)) notFound();
  const r = await getReference(getDb(), id);
  if (!r) notFound();
  const a = r.analysis as ReferenceAnalysis | null;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/admin/references" className="text-sm underline">
        ← 레퍼런스 목록
      </Link>
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="text-xl font-semibold">{r.title ?? r.youtubeVideoId}</h1>
        <span className="badge bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">{REFERENCE_STATUS_LABELS[r.status]}</span>
        {r.model && <span className="text-xs text-neutral-500">{r.model}</span>}
      </div>
      <dl className="flex flex-col gap-2">
        <Row label="원본 영상">
          {/* A plain link for the admin to watch on YouTube; we never embed or download it. */}
          <a href={youtubeWatchUrl(r.youtubeVideoId)} target="_blank" rel="noopener noreferrer" className="underline">
            유튜브에서 보기
          </a>
        </Row>
        <Row label="출처">
          {REFERENCE_SOURCE_LABELS[r.source]}
          {r.keyword ? ` · ${r.keyword}` : ""}
        </Row>
        <Row label="채널">{r.channelTitle ?? "-"}</Row>
        <Row label="길이 · 조회수">
          {r.durationSec !== null ? `${r.durationSec}초` : "-"} · {r.viewCount !== null ? `${r.viewCount.toLocaleString("ko-KR")}회` : "-"}
        </Row>
      </dl>

      {r.status === "failed" && <p className="text-sm text-red-600">실패: {r.error}</p>}
      {r.status !== "pending" && (
        <div>
          <ActionButton action={retryReferenceAction.bind(null, r.id)} label={r.status === "failed" ? "다시 분석" : "새로 분석"} />
        </div>
      )}

      {a && (
        <section className="flex flex-col gap-3 border-t border-neutral-200 pt-4 dark:border-neutral-800">
          <h2 className="font-semibold">분석서</h2>
          <dl className="flex flex-col gap-2">
            <Row label="훅 유형">{a.hookType}</Row>
            <Row label="훅">{a.hook}</Row>
            <Row label="장면 · 컷">
              {a.sceneCount}장면 · 평균 {a.avgCutSec}초
            </Row>
            <Row label="구성">
              <ol className="list-decimal pl-5">
                {a.structure.map((s, i) => (
                  <li key={i}>
                    {s.role} ({s.seconds}초)
                  </li>
                ))}
              </ol>
            </Row>
            <Row label="자막 스타일">{a.subtitleStyle}</Row>
            <Row label="강조한 기능">{a.highlightedFeatures.length > 0 ? a.highlightedFeatures.join(", ") : "-"}</Row>
            <Row label="CTA">{a.cta}</Row>
            <Row label="적용할 점">
              <ul className="list-disc pl-5">
                {a.takeaways.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </Row>
          </dl>
        </section>
      )}
    </div>
  );
}
