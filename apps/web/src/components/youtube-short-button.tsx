"use client";

import { useEffect, useRef, useState } from "react";

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * "영상 보기" on /links: opens our own YouTube Short in a dialog. The player (youtube-nocookie) is
 * only created after the reader clicks, so nothing loads or plays on page entry; closing removes it.
 */
export function YoutubeShortButton({ youtubeId, title }: { youtubeId: string; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  if (!YOUTUBE_ID.test(youtubeId)) return null;
  return (
    <>
      <button type="button" className="btn shrink-0 text-xs" onClick={() => setOpen(true)}>
        영상 보기
      </button>
      <dialog
        ref={dialog}
        aria-label={`${title} 영상`}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          // A click on the dark backdrop (the dialog itself, not its content) closes it.
          if (e.target === e.currentTarget) setOpen(false);
        }}
        className="m-auto w-[min(92vw,380px)] bg-transparent p-0 backdrop:bg-black/80"
      >
        <div className="flex flex-col gap-2">
          <button type="button" className="btn self-end text-xs" onClick={() => setOpen(false)}>
            닫기
          </button>
          {open && (
            <div className="aspect-[9/16] w-full overflow-hidden rounded bg-black">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=1&rel=0&playsinline=1`}
                title={title}
                className="h-full w-full"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
