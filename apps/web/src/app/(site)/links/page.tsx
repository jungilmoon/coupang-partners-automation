// Step 11: the single profile link for every social account. Latest videos and a code box.
// Codes are looked up in the DB; the page only shows a link the reader can click (no redirect).
import { normalizeVideoCode } from "@repo/content";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Disclosure } from "@/components/disclosure";
import { YoutubeShortButton } from "@/components/youtube-short-button";
import { cachedVideo, cachedVideoList } from "@/lib/public-data";

export const metadata: Metadata = {
  title: "영상 속 상품 찾기",
  description: "숏폼 영상의 코드로 영상에 나온 상품과 가이드를 찾습니다.",
  robots: { index: false, follow: true },
};

const kstDate = (d: Date) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" }).format(d);

async function CodeResult({ searchParams }: { searchParams: PageProps<"/links">["searchParams"] }) {
  const { code } = await searchParams;
  const raw = typeof code === "string" ? code : "";
  if (!raw.trim()) return null;
  const normalized = normalizeVideoCode(raw);
  const video = normalized ? await cachedVideo(normalized) : null;
  if (!video) return <p className="text-sm text-red-600">코드 &ldquo;{raw.trim().slice(0, 10)}&rdquo;에 맞는 영상이 없습니다. 영상 끝에 나온 세 글자를 확인하세요.</p>;
  return (
    <p className="text-sm">
      <Link href={`/v/${video.code}`} className="font-medium underline">
        {video.code} · {video.postTitle}
      </Link>
    </p>
  );
}

async function CodeBox({ searchParams }: { searchParams: PageProps<"/links">["searchParams"] }) {
  const { code } = await searchParams;
  return (
    <form action="/links" className="flex gap-2">
      <label htmlFor="code" className="sr-only">
        영상 코드
      </label>
      <input
        id="code"
        name="code"
        defaultValue={typeof code === "string" ? code : ""}
        maxLength={10}
        autoCapitalize="characters"
        className="input w-32 font-mono uppercase"
        placeholder="예: K7P"
      />
      <button type="submit" className="btn-primary">
        찾기
      </button>
    </form>
  );
}

async function VideoList() {
  const videos = await cachedVideoList();
  if (videos.length === 0) return <p className="text-sm text-neutral-500">아직 영상이 없습니다.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {videos.map((v) => (
        <li key={v.code} className="flex items-center gap-3 rounded border border-neutral-200 p-3 dark:border-neutral-800">
          <Link href={`/v/${v.code}`} className="flex flex-1 items-center gap-3 hover:underline">
            <span className="font-mono font-semibold">{v.code}</span>
            <span className="flex-1">{v.postTitle}</span>
          </Link>
          <span className="shrink-0 text-xs text-neutral-500">{kstDate(v.createdAt)}</span>
          {v.youtubeId && <YoutubeShortButton youtubeId={v.youtubeId} title={v.postTitle} />}
        </li>
      ))}
    </ul>
  );
}

export default function LinksPage({ searchParams }: PageProps<"/links">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">영상 속 상품 찾기</h1>
      <Disclosure />
      <p className="text-sm text-neutral-600 dark:text-neutral-400">영상 끝에 나온 코드를 넣거나, 아래 최신 영상 목록에서 고르세요.</p>
      <Suspense>
        <CodeBox searchParams={searchParams} />
        <CodeResult searchParams={searchParams} />
      </Suspense>
      <h2 className="text-lg font-semibold">최신 영상</h2>
      <Suspense fallback={<p className="text-sm text-neutral-500">불러오는 중…</p>}>
        <VideoList />
      </Suspense>
    </div>
  );
}
