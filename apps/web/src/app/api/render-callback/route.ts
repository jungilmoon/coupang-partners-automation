// GitHub Actions -> site (step 11-3b): the render run reports its result here. The raw body must
// carry an HMAC-SHA256 signature made with RENDER_CALLBACK_SECRET (x-render-signature), and only
// the run the worker started last can change the video (render_id).
import { RenderCallbackSchema, completeVideoRender, verifyRenderCallback } from "@repo/content";
import { revalidateTag } from "next/cache";
import { PUBLIC_TAG } from "../../../lib/cache-tags";
import { getDb } from "@/lib/db";

const MAX_BODY = 4_096;

export async function POST(request: Request) {
  const secret = process.env.RENDER_CALLBACK_SECRET;
  if (!secret) return Response.json({ error: "render callback is not configured" }, { status: 503 });
  // Unauthenticated endpoint: refuse a large body before reading it, then check the real size.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
  if (!verifyRenderCallback(secret, body, request.headers.get("x-render-signature") ?? "")) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  const payload = RenderCallbackSchema.safeParse(json);
  if (!payload.success) return Response.json({ error: "invalid payload" }, { status: 400 });
  const result = await completeVideoRender(getDb(), { payload: payload.data, now: new Date() });
  // A stale or unknown run is not an error for the caller: nothing changed (409 for the logs).
  if (!result.applied) return Response.json({ applied: false }, { status: 409 });
  revalidateTag(PUBLIC_TAG, { expire: 0 });
  return Response.json({ applied: true, status: result.status });
}
