import { LIBRARY_MAX_BYTES, kstDate, libraryFile, listLibraryClips, presignR2Url, r2CredentialsFromEnv } from "@repo/content";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ActionButton } from "../../action-button";
import { setLibraryClipEnabledAction } from "../../actions";
import { LibraryUploadForm } from "./upload-form";

export const metadata = { title: "자료 영상 보관함" };

export default async function VideoLibraryPage() {
  await requireAdmin("operator");
  await connection();
  const clips = await listLibraryClips(getDb());
  const r2 = r2CredentialsFromEnv(process.env);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="/admin/videos" className="text-sm text-neutral-500 hover:underline">
          ← 숏폼 영상
        </Link>
        <h1 className="text-xl font-semibold">자료 영상 보관함</h1>
        <p className="text-sm text-neutral-500">
          광고형 영상의 상황 장면에 쓰는 실사 영상입니다. 대본이 나오면 영상 사이트에서 찾은 것과 여기 있는 것 중에서 장면에 맞는 영상을 고릅니다. 최근 30일 안에 쓴 영상은 쉬게 합니다. 원하지 않는 영상은 &ldquo;사용 안 함&rdquo;으로 바꾸면 다음 영상부터
          나오지 않습니다. 얼굴이 뚜렷한 사람, 어린이, 상표가 보이는 영상은 넣지 마세요.
        </p>
      </div>
      <details className="rounded border border-neutral-300 p-3 dark:border-neutral-700">
        <summary className="cursor-pointer font-semibold">영상 넣기</summary>
        <div className="mt-3">
          <LibraryUploadForm maxMb={LIBRARY_MAX_BYTES / 1024 / 1024} />
        </div>
      </details>
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">
          보관함 <span className="text-sm font-normal text-neutral-500">· 사용 {clips.filter((c) => c.enabled).length}편 / 전체 {clips.length}편</span>
        </h2>
        {clips.length === 0 && <p className="text-sm text-neutral-500">아직 영상이 없습니다. &ldquo;영상 넣기&rdquo;로 첫 영상을 올려 주세요.</p>}
        <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {clips.map((c) => (
            <li key={c.id} className={`flex flex-col gap-2 text-sm ${c.enabled ? "" : "opacity-50"}`}>
              {r2 && (
                <video
                  src={`${presignR2Url(r2, { key: libraryFile(c.id), expiresSec: 3600 })}#t=${c.startSec + 1}`}
                  aria-label={c.title}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="aspect-[9/16] w-full rounded bg-black object-cover"
                />
              )}
              <p className="font-medium">{c.title}</p>
              <p className="text-xs text-neutral-500">{c.shows}</p>
              <p className="text-xs text-neutral-500">
                {c.lastUsedAt ? `마지막 사용 ${kstDate(c.lastUsedAt)}` : "아직 안 씀"} ·{" "}
                <a href={c.page} target="_blank" rel="noreferrer" className="underline">
                  출처
                </a>
              </p>
              <ActionButton action={setLibraryClipEnabledAction.bind(null, c.id, !c.enabled)} label={c.enabled ? "사용 안 함" : "다시 사용"} pendingLabel="바꾸는 중…" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
