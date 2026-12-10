import { z } from "zod";
import { GuideDraftSchema, type GuideDraft } from "./draft-schema";
import { isValidSlug } from "./slug";
import type { LlmClient } from "./llm";
import type { DraftInput } from "./types";

export class DraftValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string | string[]) {
    const list = Array.isArray(issues) ? issues : [issues];
    super(`Invalid draft: ${list.join("; ")}`);
    this.issues = list;
    this.name = "DraftValidationError";
  }
}

/**
 * Always appended to the (editable) prompt body, so a new prompt version saved in the admin can
 * never drop the DB-only rules.
 */
export const FIXED_PROMPT_RULES = [
  "## 고정 규칙 (프롬프트 버전과 관계없이 항상 적용)",
  "- 가격과 가격 기준일은 본문에 쓰지 않습니다. 화면이 DB 값으로 따로 표시합니다.",
  "- 입력에 없는 숫자(용량, 크기, 시간, 평점, 리뷰 수, 할인율 등)와 스펙을 만들지 않습니다.",
  "- 대가성 문구는 템플릿이 넣으므로 직접 쓰지 않습니다.",
  "- productId는 입력 값만 쓰고, 입력의 모든 상품을 한 번씩 다룹니다.",
  "- 본문에서는 상품을 이름(또는 \"첫 번째 상품\"처럼 순서)으로 부릅니다. \"5번 상품\", \"상품 ID\"처럼 productId 숫자를 독자에게 보이게 쓰지 않습니다.",
  "- slug에는 글 주소로 쓸 영문 소문자 단어를 하이픈으로 이어 3~6단어로 씁니다(예: dehumidifier-buying-guide). 한글과 대문자는 쓰지 않습니다.",
].join("\n");

/**
 * What the LLM returns: the draft body plus a suggested URL slug. The slug is split off and never
 * stored in the body.
 */
export const LlmDraftSchema = z.strictObject({ ...GuideDraftSchema.shape, slug: z.string().optional() });

/** A usable suggestion follows the slug rules and is not an automatic draft- placeholder. */
function usableSlug(slug: unknown): string | null {
  return typeof slug === "string" && isValidSlug(slug) && !slug.startsWith("draft-") ? slug : null;
}

/** The user turn: DB facts as JSON. The prompt body (system) tells the model to use only these. */
export function buildUserMessage(input: DraftInput): string {
  const facts = {
    topic: { title: input.topic.title, keyword: input.topic.keyword },
    priceBasisDate: input.priceBasisDate,
    products: input.products.map((p) => ({
      productId: p.productId,
      name: p.name,
      price: p.price,
      isRocket: p.isRocket,
      triedByMe: p.triedByMe,
    })),
    notes: input.notes ?? "",
  };
  return [
    "아래 JSON의 값만 근거로 구매 가이드 초안을 써 주세요. 가격은 본문에 쓰지 마세요.",
    "```json",
    JSON.stringify(facts, null, 2),
    "```",
  ].join("\n");
}

export async function generateDraft({
  llm,
  prompt,
  input,
}: {
  llm: LlmClient;
  prompt: { body: string; version: number };
  input: DraftInput;
}): Promise<{ draft: GuideDraft; model: string; promptVersion: number; slugSuggestion: string | null }> {
  const raw = await llm.complete({
    system: `${prompt.body.trimEnd()}\n\n${FIXED_PROMPT_RULES}`,
    user: buildUserMessage(input),
    schema: LlmDraftSchema,
  });
  let body = raw;
  let slugSuggestion: string | null = null;
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw) && "slug" in raw) {
    const { slug, ...rest } = raw as Record<string, unknown>;
    slugSuggestion = usableSlug(slug);
    body = rest;
  }
  return { draft: validateDraft(body, input), model: llm.model, promptVersion: prompt.version, slugSuggestion };
}

/** Schema check plus: every input product appears exactly once and nothing else is referenced. */
export function validateDraft(raw: unknown, input: DraftInput): GuideDraft {
  const parsed = GuideDraftSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DraftValidationError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const draft = parsed.data;
  const known = new Set(input.products.map((p) => p.productId));
  const issues: string[] = [];
  const seen = new Set<number>();
  for (const p of draft.products) {
    if (!known.has(p.productId)) issues.push(`unknown productId ${p.productId}`);
    if (seen.has(p.productId)) issues.push(`duplicate productId ${p.productId}`);
    seen.add(p.productId);
  }
  for (const id of known) if (!seen.has(id)) issues.push(`missing productId ${id}`);
  for (const row of draft.comparison.rows) {
    if (!known.has(row.productId)) issues.push(`unknown productId ${row.productId} in comparison`);
  }
  if (issues.length > 0) throw new DraftValidationError(issues);
  return draft;
}
