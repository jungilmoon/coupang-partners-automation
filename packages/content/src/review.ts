// Review workflow for the admin (step 5): load a draft with its checks, edit it, approve it into a
// publish slot, and move posts between statuses. Checks always run on the server from DB values.
import { schema, type PostStatus, type ProductSource } from "@repo/db";
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { allChecksPassed, runChecks, type CheckResult } from "./checks";
import { kstDate, loadExistingPostTexts, type ContentDb } from "./db";
import { GuideDraftSchema, type GuideDraft } from "./draft-schema";
import { fixForbiddenWords, type WordReplacement } from "./forbidden-fix";
import { DraftValidationError, validateDraft } from "./generate-draft";
import { getSettings } from "@repo/db";
import { recordDecision } from "./decisions";
import { coupangPageUrl } from "./manual-products";
import { isValidSlug } from "./slug";
import type { DraftInput } from "./types";

export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewError";
  }
}

export class ApprovalBlockedError extends ReviewError {
  /** Only the failing checks. */
  readonly checks: CheckResult[];
  constructor(checks: CheckResult[]) {
    super("자동 점검을 통과하지 못해 승인할 수 없습니다.");
    this.name = "ApprovalBlockedError";
    this.checks = checks;
  }
}

/** Manual status changes. → scheduled only via approveDraft, → published only by the worker. */
export const ALLOWED_TRANSITIONS: Readonly<Record<PostStatus, readonly PostStatus[]>> = Object.freeze({
  topic_candidate: [],
  products_collected: [],
  draft: ["in_review", "unpublished"],
  in_review: ["draft", "unpublished"],
  scheduled: ["in_review", "unpublished"],
  published: ["needs_update", "unpublished"],
  needs_update: ["in_review", "unpublished"],
  unpublished: ["in_review"],
});

const APPROVABLE: readonly PostStatus[] = ["draft", "in_review"];
const EDITABLE: readonly PostStatus[] = ["draft", "in_review", "needs_update"];

export interface ReviewView {
  post: {
    id: number;
    slug: string;
    title: string;
    status: PostStatus;
    type: (typeof schema.postType.enumValues)[number];
    priceBasisDate: string | null;
    editorNotes: string | null;
    scheduledAt: Date | null;
    /** First publication; once set, the slug is locked. */
    publishedAt: Date | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    llmModel: string | null;
    promptVersion: number | null;
  };
  input: DraftInput;
  draft: GuideDraft | null;
  draftError: string | null;
  checks: CheckResult[];
  canApprove: boolean;
  /** Per-product price state for the review screen (manual products can be rechecked there). */
  priceProducts: PriceProduct[];
}

export interface PriceProduct {
  productId: number;
  name: string;
  price: number;
  source: ProductSource;
  /** KST date of the last price check, or null if never checked. */
  lastCheckedDate: string | null;
  isAvailable: boolean;
  /** Plain Coupang page (not an affiliate link) to read the current price from. */
  pageUrl: string | null;
}

async function loadPriceProducts(db: ContentDb, postId: number): Promise<PriceProduct[]> {
  const rows = await db
    .select({
      productId: schema.products.id,
      name: schema.products.name,
      price: schema.products.price,
      source: schema.products.source,
      lastCheckedAt: schema.products.lastCheckedAt,
      isAvailable: schema.products.isAvailable,
      coupangProductId: schema.products.coupangProductId,
      deeplinkUrl: schema.links.deeplinkUrl,
    })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .leftJoin(schema.links, eq(schema.links.id, schema.postProducts.linkId))
    .where(eq(schema.postProducts.postId, postId))
    .orderBy(asc(schema.postProducts.rank));
  return rows.map(({ lastCheckedAt, coupangProductId, deeplinkUrl, ...r }) => ({
    ...r,
    lastCheckedDate: lastCheckedAt ? kstDate(lastCheckedAt) : null,
    pageUrl: coupangPageUrl(coupangProductId, deeplinkUrl),
  }));
}

async function loadPost(db: ContentDb, postId: number) {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId));
  return post ?? null;
}

async function buildInput(db: ContentDb, post: typeof schema.posts.$inferSelect): Promise<DraftInput> {
  const rows = await db
    .select({ pp: schema.postProducts, p: schema.products })
    .from(schema.postProducts)
    .innerJoin(schema.products, eq(schema.products.id, schema.postProducts.productId))
    .where(eq(schema.postProducts.postId, post.id))
    .orderBy(asc(schema.postProducts.rank));
  const [topic] = post.topicId ? await db.select().from(schema.topics).where(eq(schema.topics.id, post.topicId)) : [];
  return {
    topic: topic
      ? { id: topic.id, title: topic.title, keyword: topic.keyword, categoryId: topic.categoryId }
      : { id: null, title: post.title, keyword: "", categoryId: post.categoryId },
    products: rows.map(({ pp, p }) => ({
      productId: p.id,
      name: p.name,
      price: p.price,
      isRocket: p.isRocket,
      triedByMe: p.triedByMe,
      linkId: pp.linkId,
      isAvailable: p.isAvailable,
    })),
    priceBasisDate: post.priceBasisDate ?? "",
    notes: post.editorNotes ?? undefined,
  };
}

/** Validates a body against the post's products; returns the draft or the error text. */
function tryDraft(body: unknown, input: DraftInput): { draft: GuideDraft | null; draftError: string | null } {
  try {
    return { draft: validateDraft(body, input), draftError: null };
  } catch (e) {
    if (e instanceof DraftValidationError) return { draft: null, draftError: e.issues.join("; ") };
    throw e;
  }
}

export async function loadDraftForReview(
  db: ContentDb,
  postId: number,
  opts: { now?: Date } = {},
): Promise<ReviewView | null> {
  const post = await loadPost(db, postId);
  if (!post) return null;
  const input = await buildInput(db, post);
  const { draft, draftError } = tryDraft(post.bodyJson, input);
  const checks = draft
    ? runChecks({
        draft,
        input,
        existingPosts: await loadExistingPostTexts(db, { excludePostId: post.id }),
        now: opts.now ?? new Date(),
      })
    : [];
  return {
    post: {
      id: post.id,
      slug: post.slug,
      title: post.title,
      status: post.status,
      type: post.type,
      priceBasisDate: post.priceBasisDate,
      editorNotes: post.editorNotes,
      scheduledAt: post.scheduledAt,
      publishedAt: post.publishedAt,
      reviewedBy: post.reviewedBy,
      reviewedAt: post.reviewedAt,
      llmModel: post.llmModel,
      promptVersion: post.promptVersion,
    },
    input,
    draft,
    draftError,
    checks,
    canApprove: draft !== null && allChecksPassed(checks) && APPROVABLE.includes(post.status),
    priceProducts: await loadPriceProducts(db, post.id),
  };
}

/** Saves an edited body (and notes). The disclosure is not part of the body, so it cannot be edited. */
export async function updateDraft(
  db: ContentDb,
  postId: number,
  { draft, editorNotes, slug }: { draft: unknown; editorNotes?: string | null; slug?: string },
  opts: { now?: Date } = {},
): Promise<ReviewView> {
  const post = await loadPost(db, postId);
  if (!post) throw new ReviewError(`글 #${postId}을 찾을 수 없습니다.`);
  if (!EDITABLE.includes(post.status)) throw new ReviewError("예약되었거나 발행된 글은 편집할 수 없습니다. 먼저 검수로 되돌리세요.");
  if (slug !== undefined && slug !== post.slug) {
    // Search engines, shared links and video landings already point at the published address.
    if (post.publishedAt) throw new ReviewError("발행된 적이 있는 글은 주소(slug)를 바꿀 수 없습니다. 이미 공유된 링크가 열리지 않게 됩니다.");
    if (!isValidSlug(slug)) throw new ReviewError("주소(slug)는 영문 소문자, 숫자, 하이픈만 쓸 수 있습니다(3~80자).");
    const [taken] = await db
      .select({ id: schema.posts.id })
      .from(schema.posts)
      .where(and(eq(schema.posts.slug, slug), ne(schema.posts.id, postId)));
    if (taken) throw new ReviewError(`주소 "${slug}"는 다른 글이 이미 쓰고 있습니다.`);
  }
  const input = await buildInput(db, post);
  const valid = validateDraft(draft, input); // throws DraftValidationError; nothing written
  await db
    .update(schema.posts)
    .set({
      bodyJson: valid,
      title: valid.title,
      ...(editorNotes !== undefined ? { editorNotes } : {}),
      ...(slug !== undefined ? { slug } : {}),
    })
    .where(eq(schema.posts.id, postId));
  return (await loadDraftForReview(db, postId, opts))!;
}

const SLOT_HOUR_UTC = 1; // 10:00 KST
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Publish slots are 10:00 KST; a day is full once it has `limit` scheduled or published posts. */
export async function nextPublishSlot(db: ContentDb, { now, limit }: { now: Date; limit: number }): Promise<Date> {
  const kstToday = new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
  let slot = new Date(`${kstToday}T${String(SLOT_HOUR_UTC).padStart(2, "0")}:00:00.000Z`);
  if (now.getTime() >= slot.getTime()) slot = new Date(slot.getTime() + DAY_MS);

  const counts = await slotCounts(db);

  for (let i = 0; i < 366; i++) {
    const day = new Date(slot.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
    if ((counts.get(day) ?? 0) < limit) return slot;
    slot = new Date(slot.getTime() + DAY_MS);
  }
  throw new ReviewError("1년 안에 비어 있는 발행 날짜가 없습니다.");
}

/**
 * Approves one post (never in bulk): re-runs every check on the server, then schedules it in the
 * first day under the daily publish limit. Concurrent approvals are serialized with an advisory lock.
 */
export async function approveDraft(
  db: ContentDb,
  postId: number,
  { reviewer, now = new Date() }: { reviewer: string; now?: Date },
): Promise<{ scheduledAt: Date }> {
  const view = await loadDraftForReview(db, postId, { now });
  if (!view) throw new ReviewError(`글 #${postId}을 찾을 수 없습니다.`);
  const blocked = approvalBlock(view);
  if (blocked) throw blocked;

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('publish-slots'))`);
    const { dailyPublishLimit } = await getSettings(tx);
    const [current] = await tx.select({ publishedAt: schema.posts.publishedAt }).from(schema.posts).where(eq(schema.posts.id, postId));
    // The limit is for new posts; a republication takes the next 10:00 KST.
    const limit = current?.publishedAt ? Number.POSITIVE_INFINITY : dailyPublishLimit;
    const scheduledAt = await nextPublishSlot(tx as unknown as ContentDb, { now, limit });
    const updated = await tx
      .update(schema.posts)
      .set({ status: "scheduled", scheduledAt, reviewedBy: reviewer, reviewedAt: now })
      .where(and(eq(schema.posts.id, postId), inArray(schema.posts.status, [...APPROVABLE])))
      .returning({ id: schema.posts.id });
    if (updated.length === 0) throw new ReviewError("다른 사람이 먼저 상태를 바꿨습니다. 새로 고침 후 다시 시도하세요.");
    return { scheduledAt };
  });
  // Step 15: a person's approval is a human "pass" next to the checks' pass (automatic ones are not counted).
  // Recorded after the approval committed; a failure here must not look like a failed approval.
  if (reviewer !== AUTO_REVIEWER) {
    await recordDecision(db, { kind: "draft", targetId: postId, autoVerdict: "pass", humanVerdict: "pass", now }).catch(() => undefined);
  }
  return result;
}

/** Why approveDraft would refuse this draft (null when it can be approved). */
function approvalBlock(view: ReviewView): ReviewError | null {
  if (!APPROVABLE.includes(view.post.status)) return new ReviewError("초안 또는 검수 대기 상태의 글만 승인할 수 있습니다.");
  if (!isValidSlug(view.post.slug) || view.post.slug.startsWith("draft-")) {
    return new ReviewError("주소(slug)를 영문으로 정한 뒤 승인하세요. draft-로 시작하는 자동 주소로는 발행하지 않습니다.");
  }
  if (!view.canApprove) {
    const failed = view.draft
      ? view.checks.filter((c) => !c.passed)
      : [{ id: "numbers" as const, label: "본문 형식", passed: false, issues: [view.draftError ?? "본문 형식 오류"] }];
    return new ApprovalBlockedError(failed);
  }
  return null;
}

/** reviewed_by of posts approved by the review-queue switch (step 12d). */
export const AUTO_REVIEWER = "자동 승인";

export interface AutoApproved {
  postId: number;
  title: string;
  scheduledAt: Date;
  /** Forbidden words replaced just before the approval. */
  replaced?: WordReplacement[];
}

/** Replaces the forbidden words that have a safe substitute in a stored draft; null when none. */
async function fixQueuedDraft(db: ContentDb, postId: number): Promise<{ title: string; replaced: WordReplacement[] } | null> {
  const post = await loadPost(db, postId);
  const parsed = GuideDraftSchema.safeParse(post?.bodyJson);
  if (!post || !parsed.success) return null;
  const { draft, replaced } = fixForbiddenWords(parsed.data);
  if (replaced.length === 0) return null;
  // Skipped when a person saved the draft (or approved it) in the meantime.
  const updated = await db
    .update(schema.posts)
    .set({ bodyJson: draft, title: draft.title })
    .where(
      and(
        eq(schema.posts.id, postId),
        inArray(schema.posts.status, [...APPROVABLE]),
        sql`${schema.posts.bodyJson} = ${JSON.stringify(post.bodyJson)}::jsonb`,
      ),
    )
    .returning({ id: schema.posts.id });
  return updated.length > 0 ? { title: draft.title, replaced } : null;
}

/**
 * Step 12d: the "초안 자동 승인" switch. Approves review-queue drafts through approveDraft (same
 * checks, same daily publish limit and 10:00 KST slots) when a person never approved the post
 * before; anything blocked stays in the queue with its reason. Oldest first.
 */
export async function autoApproveDrafts(
  db: ContentDb,
  { now = new Date(), max = 10 }: { now?: Date; max?: number } = {},
): Promise<{ approved: AutoApproved[]; skipped: { postId: number; reason: string }[] }> {
  const queue = await db
    .select({ id: schema.posts.id, title: schema.posts.title, reviewedAt: schema.posts.reviewedAt })
    .from(schema.posts)
    .where(inArray(schema.posts.status, [...APPROVABLE]))
    .orderBy(asc(schema.posts.createdAt), asc(schema.posts.id))
    .limit(max);
  const approved: AutoApproved[] = [];
  const skipped: { postId: number; reason: string }[] = [];
  for (const p of queue) {
    if (p.reviewedAt) {
      skipped.push({ postId: p.id, reason: "전에 승인된 적이 있는 글이라 사람이 다시 봅니다." });
      continue;
    }
    try {
      const fixed = await fixQueuedDraft(db, p.id);
      const { scheduledAt } = await approveDraft(db, p.id, { reviewer: AUTO_REVIEWER, now });
      approved.push({ postId: p.id, title: fixed?.title ?? p.title, scheduledAt, ...(fixed ? { replaced: fixed.replaced } : {}) });
    } catch (e) {
      const reason =
        e instanceof ApprovalBlockedError
          ? `자동 점검 실패: ${e.checks.map((c) => c.label).join(", ")}`
          : e instanceof Error
            ? e.message
            : String(e);
      skipped.push({ postId: p.id, reason });
    }
  }
  return { approved, skipped };
}

export async function changePostStatus(
  db: ContentDb,
  postId: number,
  to: PostStatus,
  { now = new Date() }: { now?: Date } = {},
): Promise<void> {
  const post = await loadPost(db, postId);
  if (!post) throw new ReviewError(`글 #${postId}을 찾을 수 없습니다.`);
  if (!ALLOWED_TRANSITIONS[post.status].includes(to)) {
    throw new ReviewError(`"${post.status}"에서 "${to}"(으)로 바꿀 수 없습니다.`);
  }
  // Step 15: the checks' verdict before a person takes a draft off the queue.
  const rejecting = APPROVABLE.includes(post.status) && to === "unpublished";
  const autoVerdict = rejecting ? ((await loadDraftForReview(db, postId, { now }))?.canApprove ? "pass" : "fail") : null;
  const updated = await db
    .update(schema.posts)
    .set({ status: to, ...(post.status === "scheduled" ? { scheduledAt: null } : {}) })
    .where(and(eq(schema.posts.id, postId), eq(schema.posts.status, post.status)))
    .returning({ id: schema.posts.id });
  if (updated.length === 0) throw new ReviewError("다른 사람이 먼저 상태를 바꿨습니다. 새로 고침 후 다시 시도하세요.");
  // Step 15: only the admin calls this. Taking a draft off the queue is a human "fail" next to the
  // checks' verdict before the change (used for the agreement rate).
  if (autoVerdict) {
    // The sample hold stays (only a person's approval ends it).
    await recordDecision(db, { kind: "draft", targetId: postId, autoVerdict, humanVerdict: "fail", now }).catch(() => undefined);
  }
}

/**
 * Moves a scheduled post to another time (operator "예약 변경"). The time must be in the future
 * and its KST day must still be under the daily publish limit (the post itself not counted).
 */
export async function reschedulePost(
  db: ContentDb,
  postId: number,
  at: Date,
  { now = new Date() }: { now?: Date } = {},
): Promise<void> {
  const post = await loadPost(db, postId);
  if (!post) throw new ReviewError(`글 #${postId}을 찾을 수 없습니다.`);
  if (post.status !== "scheduled") throw new ReviewError("예약된 글만 예약 시각을 바꿀 수 있습니다.");
  if (at.getTime() <= now.getTime()) throw new ReviewError("예약 시각은 지금보다 뒤여야 합니다.");

  const day = new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
  await db.transaction(async (tx) => {
    // Same lock as approveDraft: slot counting and the update happen one at a time.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('publish-slots'))`);
    const { dailyPublishLimit } = await getSettings(tx);
    const used = (await slotCounts(tx as unknown as ContentDb, postId)).get(day) ?? 0;
    if (!post.publishedAt && used >= dailyPublishLimit) {
      throw new ReviewError(`${day}에는 이미 하루 발행 상한(${dailyPublishLimit}건)만큼 예약·발행된 글이 있습니다.`);
    }
    await tx.update(schema.posts).set({ scheduledAt: at }).where(and(eq(schema.posts.id, postId), eq(schema.posts.status, "scheduled")));
  });
}

/**
 * Posts that use a publish slot, per KST day: scheduled posts by scheduled_at, plus every post
 * first published that day whatever its status now (unpublishing must not free a slot). A post that
 * was published before and comes back after a review uses no slot: published_at keeps its first date.
 */
async function slotCounts(db: ContentDb, excludePostId?: number): Promise<Map<string, number>> {
  const dayOf = (col: typeof schema.posts.scheduledAt | typeof schema.posts.publishedAt) =>
    sql<string>`to_char((${col} at time zone 'Asia/Seoul'), 'YYYY-MM-DD')`;
  const notSelf = excludePostId === undefined ? undefined : ne(schema.posts.id, excludePostId);
  const scheduled = await db
    .select({ day: dayOf(schema.posts.scheduledAt), n: sql<number>`count(*)::int` })
    .from(schema.posts)
    .where(and(eq(schema.posts.status, "scheduled"), isNotNull(schema.posts.scheduledAt), isNull(schema.posts.publishedAt), notSelf))
    .groupBy(dayOf(schema.posts.scheduledAt));
  const published = await db
    .select({ day: dayOf(schema.posts.publishedAt), n: sql<number>`count(*)::int` })
    .from(schema.posts)
    .where(and(isNotNull(schema.posts.publishedAt), notSelf))
    .groupBy(dayOf(schema.posts.publishedAt));
  const counts = new Map<string, number>();
  for (const r of [...scheduled, ...published]) counts.set(r.day, (counts.get(r.day) ?? 0) + Number(r.n));
  return counts;
}
