"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Length of the chosen file, read by the browser itself. */
const readDuration = (file: File) =>
  new Promise<number>((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (n: number) => {
      URL.revokeObjectURL(url);
      resolve(n);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(video.duration);
    video.onerror = () => done(Number.NaN);
    video.src = url;
  });

export function LibraryUploadForm({ maxMb }: { maxMb: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ error?: string; message?: string }>({});

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) return setResult({ error: "MP4 파일을 골라 주세요." });
    if (file.size > maxMb * 1024 * 1024) return setResult({ error: `파일은 ${maxMb}MB까지 올릴 수 있습니다. 1080p로 받아 주세요.` });
    setBusy(true);
    setResult({});
    try {
      const text = (name: string) => String(data.get(name) ?? "");
      const query = new URLSearchParams({ page: text("page"), title: text("title"), shows: text("shows"), tags: text("tags"), start: text("start"), duration: String(await readDuration(file)) });
      const res = await fetch(`/api/library-upload?${query}`, { method: "POST", body: file });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || body.ok !== true) return setResult({ error: body.error ?? "올리지 못했습니다. 다시 로그인한 뒤 해 보세요." });
      setResult({ message: "보관함에 넣었습니다." });
      form.reset();
      router.refresh();
    } catch {
      setResult({ error: "올리지 못했습니다. 인터넷 연결을 확인해 주세요." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 text-sm">
      <label className="flex flex-col gap-1">
        영상 파일 (MP4, {maxMb}MB까지)
        <input type="file" name="file" accept="video/mp4" required className="input" />
      </label>
      <label className="flex flex-col gap-1">
        영상 페이지 주소 (Pexels, Pixabay, Coverr)
        <input type="url" name="page" required maxLength={300} placeholder="https://www.pexels.com/video/…" className="input" />
      </label>
      <label className="flex flex-col gap-1">
        제목
        <input name="title" required maxLength={100} placeholder="식탁 닦기" className="input" />
      </label>
      <label className="flex flex-col gap-1">
        화면에 보이는 것
        <input name="shows" required minLength={5} maxLength={300} placeholder="행주로 나무 식탁을 닦는 손, 얼굴 안 보임" className="input" />
      </label>
      <label className="flex flex-col gap-1">
        영어 태그 (영상 사이트에 적힌 태그를 2개 이상 복사, 이 태그로 장면에 맞는지 찾습니다)
        <input name="tags" required maxLength={200} placeholder="wiping, wooden table, cloth" className="input" />
      </label>
      <label className="flex flex-col gap-1">
        쓸 부분이 시작하는 시각(초)
        <input type="number" name="start" min={0} step="0.1" defaultValue={0} className="input w-32" />
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "올리는 중…" : "보관함에 넣기"}
        </button>
        <span role="status" className={result.error ? "text-red-600" : "text-green-700"}>
          {result.error ?? result.message}
        </span>
      </div>
    </form>
  );
}
