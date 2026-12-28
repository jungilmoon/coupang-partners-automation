import { DISCLOSURE_TEXT, loadDraftForReview, priceLabel } from "@repo/content";
import { POST_STATUS_LABELS } from "@repo/db";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { DraftEditor } from "./draft-editor";

export const metadata = { title: "초안 편집" };

export default async function DraftPage({ params }: PageProps<"/admin/drafts/[id]">) {
  await requireAdmin();
  await connection();
  const id = Number.parseInt((await params).id, 10);
  if (!Number.isInteger(id)) notFound();
  const view = await loadDraftForReview(getDb(), id, { now: new Date() });
  if (!view) notFound();

  const editable = ["draft", "in_review", "needs_update"].includes(view.post.status);
  const products = view.input.products.map((p) => ({
    productId: p.productId,
    name: p.name,
    // Price + basis date come from the DB and are display-only.
    priceLabel: priceLabel(p.price, view.input.priceBasisDate || "기준일 없음"),
    isAvailable: p.isAvailable !== false,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="text-xl font-semibold">{view.post.title}</h1>
        <span className="badge bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
          {POST_STATUS_LABELS[view.post.status]}
        </span>
        <span className="text-xs text-neutral-500">
          {view.post.llmModel ?? "-"} · 프롬프트 v{view.post.promptVersion ?? "-"}
        </span>
      </div>
      <DraftEditor
        postId={view.post.id}
        disclosure={DISCLOSURE_TEXT}
        initialDraft={view.draft}
        draftError={view.draftError}
        initialNotes={view.post.editorNotes ?? ""}
        initialSlug={view.post.slug}
        slugLocked={view.post.publishedAt !== null}
        products={products}
        checks={view.checks}
        canApprove={view.canApprove}
        priceProducts={view.priceProducts}
        editable={editable}
      />
    </div>
  );
}
