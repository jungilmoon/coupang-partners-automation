"use client";

import type { CheckResult, GuideDraft, PriceProduct } from "@repo/content";
import { fixForbiddenWords, searchDraft, type WordReplacement } from "@repo/content/browser";
import { useActionState, useState, useTransition } from "react";
import { ActionButton } from "../../action-button";
import { approveDraftAction, regenerateDraftAction, saveDraftAction, type ActionResult } from "../../actions";
import { RecheckPriceForm } from "../../products/manual-forms";
import { DraftSearch } from "./draft-search";

type ProductInfo = { productId: number; name: string; priceLabel: string; isAvailable: boolean };

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

/** The word quoted in a forbidden-word issue: 금지어 "무조건"가 … */
const quotedWord = (issue: string) => /"([^"]+)"/.exec(issue)?.[1];

function Checklist({ checks, onFind }: { checks: CheckResult[]; onFind: (word: string) => void }) {
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {checks.map((c) => (
        <li key={c.id} className={`rounded border p-2 ${c.passed ? "border-green-300" : "border-red-300 bg-red-50 dark:bg-red-950"}`}>
          <p className="font-medium">
            {c.passed ? "✔" : "✘"} {c.label}
          </p>
          {c.issues.map((i) => {
            const word = c.id === "forbidden_words" ? quotedWord(i) : undefined;
            return (
              <p key={i} className="text-xs text-red-700 dark:text-red-300">
                {i}
                {word && (
                  <button type="button" className="ml-1 underline" onClick={() => onFind(word)}>
                    찾기
                  </button>
                )}
              </p>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

function PricePanel({ products, editable, onSaved }: { products: PriceProduct[]; editable: boolean; onSaved: () => void }) {
  return (
    <section className="flex flex-col gap-2 rounded border border-neutral-300 p-2 text-sm dark:border-neutral-700">
      <h3 className="font-medium">상품 가격 확인</h3>
      <p className="text-xs text-neutral-500">
        쿠팡 상품 페이지에서 지금 가격을 보고 넣으세요. 가격이 그대로면 버튼만 누르면 됩니다. 글의 가격 기준일은 가장 오래전에 확인한 상품의 날짜를 따릅니다.
      </p>
      <ul className="flex flex-col gap-3">
        {products.map((p) => (
          <li key={p.productId} className="flex flex-col gap-1">
            <p className="text-xs">
              {p.name}
              <span className="ml-1 text-neutral-500">(마지막 확인 {p.lastCheckedDate ?? "없음"})</span>
              {p.pageUrl && (
                <a href={p.pageUrl} target="_blank" rel="noopener noreferrer" className="ml-1 underline">
                  쿠팡에서 보기
                </a>
              )}
            </p>
            {editable ? (
              <RecheckPriceForm productId={p.productId} price={p.price} onSaved={onSaved} />
            ) : (
              <p className="text-xs text-neutral-500">
                {p.source === "manual" ? "이 상태의 글에서는 상품 화면에서 확인하세요." : "매일 03:00 가격 점검이 차례로 갱신합니다."}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DraftEditor(props: {
  postId: number;
  disclosure: string;
  initialDraft: GuideDraft | null;
  draftError: string | null;
  initialNotes: string;
  initialSlug: string;
  /** Published before: the address must not change. */
  slugLocked: boolean;
  products: ProductInfo[];
  checks: CheckResult[];
  canApprove: boolean;
  editable: boolean;
  priceProducts: PriceProduct[];
}) {
  const { postId, disclosure, products, editable } = props;
  const [draft, setDraft] = useState<GuideDraft | null>(props.initialDraft);
  const [notes, setNotes] = useState(props.initialNotes);
  const [slug, setSlug] = useState(props.initialSlug);
  const [dirty, setDirty] = useState(false);
  // Checks returned by save/approve override the server's until a price recheck refreshes the page.
  const [checksOverride, setChecksOverride] = useState<CheckResult[] | undefined>(undefined);
  const [saveState, saveAction, saving] = useActionState<ActionResult, FormData>(
    async (prev, formData) => {
      const result = await saveDraftAction(postId, prev, formData);
      if (result.ok) setDirty(false);
      if (result.checks) setChecksOverride(result.checks);
      return result;
    },
    {},
  );
  const [approveState, setApproveState] = useState<ActionResult>({});
  const [approving, startApprove] = useTransition();
  const [query, setQuery] = useState("");
  const [replaced, setReplaced] = useState<WordReplacement[]>([]);
  const onPriceSaved = () => {
    setChecksOverride(undefined);
    setApproveState({});
  };

  const checks = checksOverride ?? props.checks;
  const checksPass = checks.length > 0 && checks.every((c) => c.passed);
  const autoSlug = slug.startsWith("draft-");
  const approveLocked =
    !editable || dirty || autoSlug || !draft || !checksPass || (checksOverride === undefined && !props.canApprove);

  if (!draft) {
    return (
      <p className="rounded bg-red-50 p-3 text-sm text-red-700">
        본문 형식이 초안 형식과 맞지 않아 편집할 수 없습니다: {props.draftError}
      </p>
    );
  }

  const update = (next: GuideDraft) => {
    setDraft(next);
    setDirty(true);
  };
  const fix = fixForbiddenWords(draft);
  const byId = new Map(products.map((p) => [p.productId, p]));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="flex min-w-0 flex-col gap-5">
        <DraftSearch query={query} onQuery={setQuery} matches={searchDraft(draft, notes, query)} />
        <form action={saveAction} className="flex flex-col gap-5">
          <input type="hidden" name="draft" value={JSON.stringify(draft)} />
          <fieldset disabled={!editable} className="flex flex-col gap-5">
            <Field label="제목">
              <input data-field="title" className="input" value={draft.title} onChange={(e) => update({ ...draft, title: e.target.value })} />
            </Field>

            <Field label={props.slugLocked ? "주소(slug): 발행된 적이 있는 글이라 바꿀 수 없습니다" : "주소(slug): 영문 소문자, 숫자, 하이픈만. 승인 전에 정합니다"}>
              <input
                name="slug"
                className={`input font-mono ${props.slugLocked ? "opacity-60" : ""}`}
                readOnly={props.slugLocked}
                value={slug}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                onChange={(e) => {
                  setSlug(e.target.value);
                  setDirty(true);
                }}
              />
            </Field>

            {/* Fixed by the template. Not an input: it cannot be edited or removed. */}
            <div className="rounded border border-neutral-300 bg-neutral-50 p-3 text-sm dark:border-neutral-700 dark:bg-neutral-900">
              <p className="mb-1 text-xs text-neutral-500">대가성 문구 (제목 바로 아래 고정, 편집 불가)</p>
              <p>{disclosure}</p>
            </div>

            <Field label="요약">
              <textarea data-field="summary" className="input min-h-20" value={draft.summary} onChange={(e) => update({ ...draft, summary: e.target.value })} />
            </Field>

            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">고르는 기준</h2>
              {draft.criteria.map((c, i) => (
                <div key={i} className="flex flex-col gap-1 rounded border border-neutral-200 p-2 dark:border-neutral-800">
                  <input
                    className="input"
                    data-field={`criteria.${i}.name`}
                    value={c.name}
                    onChange={(e) => update({ ...draft, criteria: draft.criteria.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                  />
                  <textarea
                    className="input"
                    data-field={`criteria.${i}.description`}
                    value={c.description}
                    onChange={(e) =>
                      update({ ...draft, criteria: draft.criteria.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })
                    }
                  />
                </div>
              ))}
            </section>

            <section className="flex flex-col gap-3">
              <h2 className="text-sm font-medium">상품</h2>
              {draft.products.map((p, i) => {
                const info = byId.get(p.productId);
                const set = (patch: Partial<typeof p>) =>
                  update({ ...draft, products: draft.products.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={p.productId} className="flex flex-col gap-2 rounded border border-neutral-200 p-3 dark:border-neutral-800">
                    <p className="text-sm font-medium">
                      {i + 1}. {info?.name ?? `상품 #${p.productId}`}
                      {info && !info.isAvailable && <span className="badge ml-2 bg-red-100 text-red-800">품절</span>}
                    </p>
                    <p className="text-xs text-neutral-500">가격(DB 값, 편집 불가): {info?.priceLabel ?? "-"}</p>
                    <Field label="추천 대상">
                      <input data-field={`products.${i}.bestFor`} className="input" value={p.bestFor} onChange={(e) => set({ bestFor: e.target.value })} />
                    </Field>
                    <Field label="장점 (한 줄에 하나)">
                      <textarea data-field={`products.${i}.pros`} className="input min-h-16" value={p.pros.join("\n")} onChange={(e) => set({ pros: lines(e.target.value) })} />
                    </Field>
                    <Field label="단점 (한 줄에 하나)">
                      <textarea data-field={`products.${i}.cons`} className="input min-h-16" value={p.cons.join("\n")} onChange={(e) => set({ cons: lines(e.target.value) })} />
                    </Field>
                  </div>
                );
              })}
            </section>

            <section className="flex flex-col gap-2 rounded border-2 border-amber-300 p-3">
              <h2 className="text-sm font-medium">비교표</h2>
              <p className="text-xs text-amber-700">
                숫자 없는 스펙 주장(예: 저소음, 스테인리스)은 자동 점검으로 잡지 못합니다. 칸마다 상세 페이지와 맞는지 확인하세요.
              </p>
              <div className="overflow-x-auto">
                <table className="table-admin">
                  <thead>
                    <tr>
                      <th>상품</th>
                      {draft.comparison.columns.map((col, ci) => (
                        <th key={ci}>
                          <input
                            className="input w-28"
                            data-field={`columns.${ci}`}
                            value={col}
                            onChange={(e) =>
                              update({
                                ...draft,
                                comparison: { ...draft.comparison, columns: draft.comparison.columns.map((x, j) => (j === ci ? e.target.value : x)) },
                              })
                            }
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {draft.comparison.rows.map((row, ri) => (
                      <tr key={ri}>
                        <td>{byId.get(row.productId)?.name ?? row.productId}</td>
                        {row.cells.map((cell, ci) => (
                          <td key={ci}>
                            <input
                              className="input w-28"
                              data-field={`rows.${ri}.${ci}`}
                              value={cell}
                              onChange={(e) =>
                                update({
                                  ...draft,
                                  comparison: {
                                    ...draft.comparison,
                                    rows: draft.comparison.rows.map((r, j) =>
                                      j === ri ? { ...r, cells: r.cells.map((x, k) => (k === ci ? e.target.value : x)) } : r,
                                    ),
                                  },
                                })
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">자주 묻는 질문</h2>
              {draft.faq.map((f, i) => (
                <div key={i} className="flex flex-col gap-1 rounded border border-neutral-200 p-2 dark:border-neutral-800">
                  <input
                    className="input"
                    data-field={`faq.${i}.q`}
                    value={f.q}
                    onChange={(e) => update({ ...draft, faq: draft.faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)) })}
                  />
                  <textarea
                    className="input"
                    data-field={`faq.${i}.a`}
                    value={f.a}
                    onChange={(e) => update({ ...draft, faq: draft.faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)) })}
                  />
                </div>
              ))}
            </section>

            <Field label="내 경험 메모 (직접 써 본 경험, 측정값. 여기에 적은 숫자는 본문에 써도 됩니다)">
              <textarea
                name="editorNotes"
                data-field="notes"
                className="input min-h-20"
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  setDirty(true);
                }}
              />
            </Field>
          </fieldset>

          {editable && (
            <div className="flex items-center gap-3">
              <button type="submit" disabled={saving || !dirty} className="btn-primary">
                {saving ? "저장 중…" : "저장하고 다시 점검"}
              </button>
              {saveState.error && <p className="text-sm text-red-600">{saveState.error}</p>}
              {saveState.message && !dirty && <p className="text-sm text-green-700">{saveState.message}</p>}
            </div>
          )}
        </form>
      </div>

      <aside className="flex flex-col gap-3 lg:sticky lg:top-16 lg:self-start">
        <h2 className="text-sm font-semibold">자동 점검</h2>
        <Checklist checks={checks} onFind={setQuery} />
        {editable && fix.replaced.length > 0 && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              update(fix.draft);
              setReplaced(fix.replaced);
            }}
          >
            금지어 자동으로 바꾸기 ({fix.replaced.length}곳)
          </button>
        )}
        {replaced.length > 0 && (
          <div className="rounded border border-green-300 p-2 text-xs">
            <p className="font-medium">{dirty ? "바꿨습니다. 확인한 뒤 저장하세요." : "바꾼 문장"}</p>
            {replaced.map((r, i) => (
              <p key={i}>
                {r.from} → {r.to}: {r.sentence}
              </p>
            ))}
          </div>
        )}
        {props.priceProducts.length > 0 && (
          <PricePanel products={props.priceProducts} editable={editable} onSaved={onPriceSaved} />
        )}
        <button
          type="button"
          disabled={approveLocked || approving}
          className="btn-primary"
          onClick={() =>
            startApprove(async () => {
              const result = await approveDraftAction(postId);
              setApproveState(result);
              if (result.checks) setChecksOverride(result.checks);
            })
          }
        >
          {approving ? "승인 중…" : "승인하고 예약"}
        </button>
        {dirty && <p className="text-xs text-neutral-500">수정한 내용을 저장해야 승인할 수 있습니다.</p>}
        {autoSlug && (
          <p className="text-xs text-amber-700">
            주소가 자동 이름(draft-…)입니다. 왼쪽 주소 칸에 영문 주소(예: dehumidifier-buying-guide)를 넣고 저장해야 승인할 수 있습니다.
          </p>
        )}
        {!checksPass && <p className="text-xs text-red-600">점검을 모두 통과해야 승인할 수 있습니다.</p>}
        {approveState.error && <p className="text-sm text-red-600">{approveState.error}</p>}
        {approveState.message && <p className="text-sm text-green-700">{approveState.message}</p>}
        <ActionButton
          action={regenerateDraftAction.bind(null, postId)}
          label="재생성"
          disabled={!editable}
          title="워커가 현재 프롬프트로 초안을 다시 만듭니다(지금 내용은 덮어씀)"
        />
      </aside>
    </div>
  );
}
