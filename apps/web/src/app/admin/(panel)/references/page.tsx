import {
  REFERENCE_DAILY_ANALYSIS_LIMIT,
  REFERENCE_DAILY_SEARCH_LIMIT,
  listReferences,
  referenceUsageToday,
  type ReferenceAnalysis,
} from "@repo/content";
import { REFERENCE_SOURCE_LABELS, REFERENCE_STATUS_LABELS } from "@repo/db";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { KeywordSearchForm, ReferenceUrlForm } from "./forms";

export const metadata = { title: "레퍼런스" };

const kstDateTime = (d: Date) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(d);

const STATUS_BADGE = {
  pending: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  analyzed: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
} as const;

export default async function ReferencesPage() {
  await requireAdmin("operator");
  await connection();
  const db = getDb();
  const [rows, usage] = await Promise.all([listReferences(db), referenceUsageToday(db, new Date())]);
  const searchFull = usage.searches >= REFERENCE_DAILY_SEARCH_LIMIT;
  const analysisFull = usage.analyses >= REFERENCE_DAILY_ANALYSIS_LIMIT;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">레퍼런스 분석</h1>
      <p className="text-sm text-neutral-500">
        인기 쇼츠의 <strong>형식</strong>(훅, 장면 수, 컷 길이, 자막, CTA)만 글로 정리합니다. 영상은 내려받지 않고, 대사는 옮겨 적지 않습니다.
        분석서는 11단계에서 우리 영상 대본을 만들 때 참고합니다.
      </p>
      <p className="text-sm">
        오늘 사용량: 유튜브 검색 {usage.searches}/{REFERENCE_DAILY_SEARCH_LIMIT}회 · 영상 분석 {usage.analyses}/{REFERENCE_DAILY_ANALYSIS_LIMIT}개
        {(searchFull || analysisFull) && <span className="ml-2 text-red-600">오늘 한도를 다 썼습니다. 내일(KST) 다시 시도하세요.</span>}
      </p>

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">키워드로 찾기</h2>
        <p className="text-sm text-neutral-500">최근 1년, 한국, 60초 이하 영상 중 조회수 상위 5개를 분석합니다. 같은 키워드는 24시간 동안 다시 검색하지 않습니다.</p>
        <KeywordSearchForm disabled={searchFull || analysisFull} />
      </section>

      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 className="font-semibold">주소 붙여넣기</h2>
        <p className="text-sm text-neutral-500">youtube.com/shorts/…, youtu.be/…, youtube.com/watch?v=… 형식의 공개 영상(3분 이하)만 받습니다.</p>
        <ReferenceUrlForm disabled={analysisFull} />
      </section>

      <table className="table-admin">
        <thead>
          <tr>
            <th>영상</th>
            <th>출처</th>
            <th>길이</th>
            <th>조회수</th>
            <th>훅 유형</th>
            <th>장면·컷</th>
            <th>상태</th>
            <th>등록</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={8} className="text-neutral-500">
                아직 레퍼런스가 없습니다.
              </td>
            </tr>
          )}
          {rows.map((r) => {
            const a = r.analysis as ReferenceAnalysis | null;
            return (
              <tr key={r.id}>
                <td>
                  <Link href={`/admin/references/${r.id}`} className="underline">
                    {r.title ?? r.youtubeVideoId}
                  </Link>
                  {r.channelTitle && <div className="text-xs text-neutral-500">{r.channelTitle}</div>}
                </td>
                <td>
                  {REFERENCE_SOURCE_LABELS[r.source]}
                  {r.keyword && <div className="text-xs text-neutral-500">{r.keyword}</div>}
                </td>
                <td className="tabular-nums">{r.durationSec !== null ? `${r.durationSec}초` : "-"}</td>
                <td className="tabular-nums">{r.viewCount !== null ? r.viewCount.toLocaleString("ko-KR") : "-"}</td>
                <td>{a?.hookType ?? "-"}</td>
                <td className="tabular-nums">{a ? `${a.sceneCount}장면 · 평균 ${a.avgCutSec}초` : "-"}</td>
                <td>
                  <span className={`badge ${STATUS_BADGE[r.status]}`}>{REFERENCE_STATUS_LABELS[r.status]}</span>
                </td>
                <td className="text-xs tabular-nums">{kstDateTime(r.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-neutral-500">유튜브에서 받은 제목·채널·길이·조회수는 30일이 지나면 지워집니다(유튜브 API 정책). 영상 ID와 분석서는 남습니다.</p>
    </div>
  );
}
