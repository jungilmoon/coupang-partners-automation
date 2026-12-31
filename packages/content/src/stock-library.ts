// The operator's footage library (2026-12-31): real clips a person has looked at, kept in the private R2
// bucket. The script comes first; its scenes are searched online and here.
import { schema } from "@repo/db";
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { ContentDb } from "./db";
import { AdAssetsSchema } from "./video-ad";
import { footageKey, isStockPageUrl, isUnsuitable, type Footage } from "./video-footage";

const c = schema.stockClips;
export type LibraryClip = typeof c.$inferSelect;

export const libraryFile = (id: number) => `library/${id}.mp4`;
export const libraryRef = (id: number) => `L${id}`;
/** An upload passes the Cloudflare tunnel (100 MB a request). */
export const LIBRARY_MAX_BYTES = 90 * 1024 * 1024;

/** Sites whose free licence allows ads; where a clip comes from is always kept. */
const SOURCES = ["coverr.co", "pexels.com", "pixabay.com"];
export const isLibraryPage = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && SOURCES.some((s) => u.hostname === s || u.hostname === `www.${s}`) && u.pathname.length > 1;
  } catch {
    return false;
  }
};

export class LibraryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryInputError";
  }
}

const Input = z.object({
  page: z.string().trim().max(300).refine(isLibraryPage, "출처는 Coverr, Pexels, Pixabay의 영상 페이지 주소여야 합니다."),
  title: z.string().trim().min(1, "제목을 넣어 주세요.").max(100, "제목은 100자까지입니다."),
  shows: z.string().trim().min(5, "무엇이 보이는지 5자 이상 적어 주세요.").max(300, "설명은 300자까지입니다."),
  /** Matching compares English words, and the stock sites tag in English. */
  tags: z.string().trim().max(200, "영어 태그는 200자까지입니다.").refine((t) => (t.match(/[a-z]{3,}/gi) ?? []).length >= 2, "영어 태그를 2개 이상 넣어 주세요. 영상 사이트에 적힌 태그를 복사하면 됩니다."),
  durationSec: z.number("영상 길이를 읽지 못했습니다.").min(3, "3초보다 긴 영상이어야 합니다.").max(600, "10분보다 짧은 영상이어야 합니다."),
  startSec: z.number("시작 시각은 숫자여야 합니다.").min(0, "시작 시각은 0초 이상이어야 합니다."),
});
export type LibraryInput = z.infer<typeof Input>;

/** The page without its query: the same clip is stored once. */
const cleanPage = (page: string) => {
  const u = new URL(page);
  return `https://${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
};

/** Checks everything that can be checked before the file is stored. */
export function parseLibraryInput(input: unknown): LibraryInput {
  const parsed = Input.safeParse(input);
  if (!parsed.success) throw new LibraryInputError(parsed.error.issues[0]!.message);
  if (parsed.data.startSec > parsed.data.durationSec - 3) throw new LibraryInputError("시작 시각 뒤로 3초 이상 남아 있어야 합니다.");
  const page = cleanPage(parsed.data.page);
  // Coverr asks for a credit, which links this page.
  if (new URL(page).hostname === "coverr.co" && !isStockPageUrl(page)) throw new LibraryInputError("Coverr는 https://coverr.co/videos/… 주소를 넣어 주세요.");
  if (isUnsuitable(parsed.data.tags)) throw new LibraryInputError("어린이, 상표, 술·담배·약 태그가 있는 영상은 넣을 수 없습니다.");
  return { ...parsed.data, page };
}

/** Stores the clip once `store` has put the file in R2; a failed upload leaves no row behind. */
export async function addLibraryClip(db: ContentDb, input: unknown, store: (key: string) => Promise<void>): Promise<number> {
  const { tags, shows, ...rest } = parseLibraryInput(input);
  const values = { ...rest, shows: `${shows} (${tags})`, enabled: false };
  // An upload that broke off may be done again; a clip that is there may not.
  const [row] = await db.insert(c).values(values).onConflictDoUpdate({ target: c.page, set: values, setWhere: eq(c.uploaded, false) }).returning({ id: c.id });
  if (!row) throw new LibraryInputError("이미 보관함에 있는 영상입니다.");
  try {
    await store(libraryFile(row.id));
    await db.update(c).set({ enabled: true, uploaded: true }).where(eq(c.id, row.id));
  } catch (e) {
    await db.delete(c).where(eq(c.id, row.id));
    throw e;
  }
  return row.id;
}

export const listLibraryClips = (db: ContentDb) => db.select().from(c).where(eq(c.uploaded, true)).orderBy(desc(c.enabled), desc(c.id));

/** Usable clips, those not seen for the longest time first. */
export const usableLibraryClips = (db: ContentDb) =>
  db.select().from(c).where(and(eq(c.enabled, true), eq(c.uploaded, true))).orderBy(sql`${c.lastUsedAt} asc nulls first`, asc(c.id));

export async function setLibraryClipEnabled(db: ContentDb, id: number, enabled: boolean): Promise<void> {
  await db.update(c).set({ enabled }).where(eq(c.id, id));
}

export async function markLibraryClipsUsed(db: ContentDb, footage: (Footage | null)[], now: Date): Promise<void> {
  const ids = footage.flatMap((f) => (f?.file ? [Number(f.id.slice(1))] : []));
  if (ids.length) await db.update(c).set({ lastUsedAt: now }).where(inArray(c.id, ids));
}

/** A clip used within this time comes after one that fits as well and was not: it may still be used again. */
export const FOOTAGE_REST_DAYS = 30;

/** The clips of one video, by name. */
export const shownFootage = (adAssets: unknown): string[] => {
  const a = AdAssetsSchema.safeParse(adAssets).data;
  return [...new Set([...(a?.shown ?? []), ...(a?.footage ?? []).flatMap((f) => (f ? [footageKey(f.page)] : [])), ...(a?.photos ?? []).map((p) => footageKey(p.page))])];
};

/** The clips (`footageKey`, found online or from the library) in the other videos made lately. */
export async function recentFootageKeys(db: ContentDb, { now, exceptVideoId }: { now: Date; exceptVideoId: number }): Promise<string[]> {
  const v = schema.videos;
  const since = new Date(now.getTime() - FOOTAGE_REST_DAYS * 24 * 3_600_000);
  const rows = await db.select({ adAssets: v.adAssets }).from(v).where(and(ne(v.id, exceptVideoId), isNotNull(v.adAssets), gte(v.updatedAt, since)));
  return [...new Set(rows.flatMap((r) => shownFootage(r.adAssets)))];
}

/** The usable clips as the picker takes them. */
export const ownFootage = async (db: ContentDb) =>
  (await usableLibraryClips(db)).map(({ id, page, title, shows, durationSec, startSec }) => ({ id: libraryRef(id), file: libraryFile(id), page, title, shows, durationSec, startSec }));
