// Puts one licensed clip into the footage library. A route instead of a Server Action: the file is streamed
// to R2, never held in the server's memory. Operators only; the browser must be on our own site.
import { LIBRARY_MAX_BYTES, LibraryInputError, addLibraryClip, presignR2Url, r2CredentialsFromEnv } from "@repo/content";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { siteUrl } from "@/lib/site";

const answer = (status: number, error?: string) => Response.json(error ? { error } : { ok: true }, { status, headers: { "Cache-Control": "no-store" } });

function fromOurSite(request: NextRequest): boolean {
  try {
    const host = new URL(request.headers.get("origin") ?? "").host;
    return host === new URL(siteUrl()).host || host === request.nextUrl.host;
  } catch {
    return false;
  }
}

/** The body again, once its first bytes are those of an MP4. */
async function mp4Body(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array> | null> {
  const reader = body.getReader();
  let head = new Uint8Array();
  while (head.length < 12) {
    const { done, value } = await reader.read();
    if (done) return null;
    head = new Uint8Array([...head, ...value]);
  }
  if (new TextDecoder("latin1").decode(head.subarray(4, 8)) !== "ftyp") {
    await reader.cancel();
    return null;
  }
  return new ReadableStream({
    start: (c) => c.enqueue(head),
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

export async function POST(request: NextRequest) {
  await requireAdmin("operator");
  if (!fromOurSite(request)) return answer(403, "이 사이트에서만 올릴 수 있습니다.");
  const r2 = r2CredentialsFromEnv(process.env);
  if (!r2) return answer(503, "R2 설정이 없어 파일을 저장할 수 없습니다.");
  const size = Number(request.headers.get("content-length"));
  if (!Number.isInteger(size) || size <= 0) return answer(411, "파일 크기를 알 수 없습니다.");
  if (size > LIBRARY_MAX_BYTES) return answer(413, `파일은 ${LIBRARY_MAX_BYTES / 1024 / 1024}MB까지 올릴 수 있습니다. 1080p로 받아 주세요.`);
  const q = request.nextUrl.searchParams;
  const input = { page: q.get("page") ?? "", title: q.get("title") ?? "", shows: q.get("shows") ?? "", tags: q.get("tags") ?? "", durationSec: Number(q.get("duration") || Number.NaN), startSec: Number(q.get("start") || 0) };
  try {
    await addLibraryClip(getDb(), input, async (key) => {
      const body = request.body && (await mp4Body(request.body));
      if (!body) throw new LibraryInputError("MP4 파일이 아닙니다.");
      const url = presignR2Url(r2, { key, expiresSec: 600, method: "PUT" });
      const res = await fetch(url, { method: "PUT", headers: { "content-type": "video/mp4", "content-length": String(size) }, body, duplex: "half" } as RequestInit & { duplex: "half" });
      if (!res.ok) throw new Error(`R2 upload failed: HTTP ${res.status}`);
    });
    return answer(200);
  } catch (e) {
    if (e instanceof LibraryInputError) return answer(400, e.message);
    console.error("[library-upload]", e instanceof Error ? e.message : "failed");
    return answer(502, "파일을 저장하지 못했습니다. 잠시 뒤 다시 해 주세요.");
  }
}
